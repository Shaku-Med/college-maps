package calendar

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"csimap/bkapp/internal/db"
)

// Runs only when TEST_DATABASE_URL is set, and only on a database that has never read a calendar, so it cannot disturb a real one.
func TestRefreshAgainstPostgres(t *testing.T) {
	address := os.Getenv("TEST_DATABASE_URL")
	if address == "" {
		t.Skip("set TEST_DATABASE_URL to run against Postgres")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	pool, err := db.Open(ctx, address)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	if _, err := db.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	var used bool
	if err := pool.QueryRow(ctx, `select checked_at is not null or terms <> '[]' from campus_calendar where id`).Scan(&used); err != nil {
		t.Fatal(err)
	}
	if used {
		t.Skip("this database already has a calendar")
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `update campus_calendar set terms = '[]', checked_at = null, problem = null, problem_since = null, alerted_at = null`)
	})

	// A spring that is always ahead of today, with weekdays that fit its year.
	year := time.Now().Year() + 1
	when := func(month time.Month, day int) (string, string) {
		date := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
		return date.Format("January 2"), date.Weekday().String()
	}
	line := func(month time.Month, day int, event string) string {
		date, weekday := when(month, day)
		return row(date, weekday, event)
	}
	good := section("SPRING "+time.Date(year, 1, 1, 0, 0, 0, 0, time.UTC).Format("2006"),
		line(time.January, 28, "Classes begin.")+line(time.February, 12, "College closed.")+line(time.February, 15, "College closed.")+
			line(time.March, 10, "No classes scheduled.")+line(time.May, 27, "Last day of spring term."))
	page, visits := good, 0
	site := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		visits++
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte(page))
	}))
	defer site.Close()

	var alerts []string
	service, err := New(pool, site.URL, slog.New(slog.NewTextHandler(io.Discard, nil)), func(_ context.Context, problem string) { alerts = append(alerts, problem) })
	if err != nil {
		t.Fatal(err)
	}
	service.client.Transport = site.Client().Transport
	refresh := func() {
		t.Helper()
		if err := service.Refresh(ctx); err != nil {
			t.Fatal(err)
		}
	}
	due := func() {
		t.Helper()
		if _, err := pool.Exec(ctx, `update campus_calendar set checked_at = now() - interval '2 days'`); err != nil {
			t.Fatal(err)
		}
	}

	refresh()
	if got := service.Terms(ctx); len(got) != 1 || len(got[0].Off) != 3 {
		t.Fatalf("after the first read: %+v", got)
	}
	refresh()
	if visits != 1 {
		t.Fatalf("read the page %d times in a day", visits)
	}

	page = "<h1>We moved</h1>"
	due()
	refresh()
	other, _ := New(pool, site.URL, service.logger, nil)
	if got := other.Terms(ctx); len(got) != 1 {
		t.Fatalf("a broken page lost the good dates: %+v", got)
	}
	if len(alerts) != 0 {
		t.Fatal("alerted on the first bad day")
	}
	var wait time.Duration
	if err := pool.QueryRow(ctx, `select checked_at + $1::interval - now() from campus_calendar`, checkEvery).Scan(&wait); err != nil {
		t.Fatal(err)
	}
	if wait < retryAfter-time.Minute || wait > retryAfter+time.Minute {
		t.Errorf("would try again in %s", wait)
	}

	if _, err := pool.Exec(ctx, `update campus_calendar set problem_since = now() - interval '4 days'`); err != nil {
		t.Fatal(err)
	}
	due()
	refresh()
	due()
	refresh()
	if len(alerts) != 1 || !strings.Contains(alerts[0], "layout") {
		t.Fatalf("alerts = %q", alerts)
	}

	page = good
	due()
	refresh()
	var problem *string
	if err := pool.QueryRow(ctx, `select problem from campus_calendar`).Scan(&problem); err != nil || problem != nil {
		t.Fatalf("still marked as broken: %v %v", problem, err)
	}

	err = db.WithScope(ctx, pool, db.Scope{Maintenance: true}, readAsAPIRole(ctx))
	if err == nil {
		t.Fatal("the API role can read the calendar table")
	}
}

func readAsAPIRole(ctx context.Context) func(tx pgx.Tx) error {
	return func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `select terms from campus_calendar`)
		return err
	}
}
