package calendar

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

func row(date, day, event string) string {
	return "<tr>\n<th><strong>" + date + "</strong></th>\n<td>" + day + "</td>\n<td><strong>" + event + "</strong></td>\n</tr>\n"
}

func section(name string, tables ...string) string {
	out := `<h3 id="x" class="accordion-toggle"><span>` + name + ` ACADEMIC CALENDAR</span></h3><div><p>Updated 12/4/26.&nbsp; Subject to change.</p>`
	for _, rows := range tables {
		out += `<table class="table"><thead><tr><th scope="row">Dates</th><th>Days</th><th>Events</th></tr></thead><tbody>` + rows + `</tbody></table>`
	}
	return out + "</div>"
}

func springRows() string {
	return row("January 18", "Monday", "College closed.") +
		row("January 28", "Thursday", "Start of Spring Term: classes begin.<br>Registration for senior citizen auditors.") +
		row("February 3", "Wednesday", "Last day to add a course for the 15-week and the 1st 7.5-week sessions.") +
		row("February 12", "Friday", "College closed.&nbsp;") +
		row("February 18", "Thursday", "Course Withdrawal period begins: a grade of W is assigned.") +
		row("March 10", "Wednesday", "No classes scheduled.") +
		row("March 11", "Thursday", "Classes follow a Wednesday schedule.") +
		row("April 21–29", "Wednesday-Thursday", "Spring Recess: no classes scheduled.") +
		row("May 20", "Thursday", "Last day of regular class meetings.") +
		row("May 21-27", "Friday-Thursday", "Final Examination Period") +
		row("May 27", "Thursday", "Last day of spring term.") +
		row("May 31", "Monday", "College closed.")
}

func TestParseReadsASemester(t *testing.T) {
	halves := row("March 27", "Saturday", "Last day of the first 7.5-week session.") + row("March 5", "Friday", "College closed.")
	terms, problems := Parse("<h1>Calendars</h1>" + section("SPRING 2027", springRows(), halves) + "<h2>Archived Academic Calendars</h2><table>" + row("May 3", "Monday", "College closed.") + "</table>")
	if len(problems) != 0 {
		t.Fatalf("problems: %q", problems)
	}
	want := []Term{{
		ID: "2027-spring", Name: "Spring 2027", Start: "2027-01-28", End: "2027-05-27", FinalsFrom: "2027-05-21",
		Off: []DayOff{
			{"2027-02-12", "2027-02-12", "College closed"},
			{"2027-03-10", "2027-03-10", ""},
			{"2027-04-21", "2027-04-29", "Spring Recess"},
		},
		Follows: []Swap{{"2027-03-11", "wed"}},
	}}
	if !reflect.DeepEqual(terms, want) {
		t.Fatalf("got  %+v\nwant %+v", terms, want)
	}
}

func TestParseWinterCrossesNewYear(t *testing.T) {
	terms, problems := Parse(section("WINTER 2029",
		row("December 28, 2028", "Thursday", "Classes begin for winter session.")+
			row("December 31-January 1", "Sunday-Monday", "College closed.")+
			row("January 19", "Friday", "Final Examinations. End of Winter Session.")))
	if len(problems) != 0 || len(terms) != 1 {
		t.Fatalf("terms %+v problems %q", terms, problems)
	}
	got := terms[0]
	if got.Start != "2028-12-28" || got.End != "2029-01-19" || !got.Short || !reflect.DeepEqual(got.Off, []DayOff{{"2028-12-31", "2029-01-01", "College closed"}}) {
		t.Fatalf("got %+v", got)
	}
}

func TestParseReadsAnyYear(t *testing.T) {
	terms, problems := Parse(section("FALL 2031",
		row("Aug. 28", "Thursday", "First day of classes")+
			row("Sept. 1", "Monday", "College is closed")+
			row("October 13", "Monday", "College closed")+
			row("October 14", "Tuesday", "Classes will follow a Monday schedule")+
			row("November 27 - 30", "Thursday - Sunday", "Thanksgiving Recess: no classes")+
			row("December 22", "Monday", "End of Fall Term")))
	if len(problems) != 0 || len(terms) != 1 {
		t.Fatalf("terms %+v problems %q", terms, problems)
	}
	if got := terms[0]; got.ID != "2031-fall" || got.Follows[0] != (Swap{"2031-10-14", "mon"}) || got.Off[2].Name != "Thanksgiving Recess" {
		t.Fatalf("got %+v", got)
	}
}

func TestParseWouldRatherSkipThanGuess(t *testing.T) {
	cases := map[string]struct {
		from, to string
		terms    int
	}{
		"a weekday that does not match": {row("March 10", "Wednesday", "No classes scheduled."), row("March 10", "Friday", "No classes scheduled."), 1},
		"a list of dates":               {row("March 10", "Wednesday", "No classes scheduled."), row("March 10 &amp; 12", "Wednesday", "No classes scheduled."), 1},
		"a day that does not exist":     {row("February 12", "Friday", "College closed.&nbsp;"), row("February 30", "Friday", "College closed."), 0},
		"no first day":                  {"classes begin", "welcome", 0},
	}
	for name, c := range cases {
		terms, problems := Parse(section("SPRING 2027", strings.Replace(springRows(), c.from, c.to, 1)))
		if len(problems) == 0 {
			t.Errorf("%s: no problem reported", name)
		}
		// Two days off left is under the minimum, so losing one here can drop the term as well.
		if len(terms) > c.terms {
			t.Errorf("%s: read %+v", name, terms)
		}
		for _, term := range terms {
			for _, off := range term.Off {
				if off.From == "2027-03-10" {
					t.Errorf("%s: kept the doubtful day", name)
				}
			}
		}
	}
	if terms, problems := Parse("<html><h1>Down for maintenance</h1></html>"); len(terms) != 0 || len(problems) != 1 {
		t.Errorf("an unrelated page gave %+v %q", terms, problems)
	}
}

func TestPartDaysStillHaveClasses(t *testing.T) {
	for _, event := range []string{"No classes after 4:00pm.", "No evening classes.", "No classes scheduled starting at 4pm"} {
		terms, _ := Parse(section("SPRING 2027", springRows()+row("May 5", "Wednesday", event)))
		if len(terms) != 1 || len(terms[0].Off) != 3 {
			t.Errorf("%q was taken for a whole day off", event)
		}
	}
}

func TestPageTextNeverReachesTheApps(t *testing.T) {
	terms, _ := Parse(section("SPRING 2027", springRows()+row("May 5", "Wednesday", "No classes &lt;script&gt;alert(1)&lt;/script&gt; visit evil.example")))
	if len(terms) != 1 {
		t.Fatal("term not read")
	}
	for _, off := range terms[0].Off {
		if off.Name != "" && off.Name != "College closed" && off.Name != "Spring Recess" {
			t.Errorf("free text got through: %q", off.Name)
		}
	}
}

func TestMergeKeepsPastTermsForAWhile(t *testing.T) {
	spring, _ := Parse(section("SPRING 2027", springRows()))
	fresh := spring[0]
	fresh.FinalsFrom = "2027-05-22"
	at := func(day string) time.Time { d, _ := parseDay(day); return d }

	if got := merge(spring, nil, at("2027-09-01")); len(got) != 1 {
		t.Errorf("a past term was dropped too soon")
	}
	if got := merge(spring, nil, at("2028-09-01")); len(got) != 0 {
		t.Errorf("an old term was kept")
	}
	if got := merge(spring, []Term{fresh}, at("2027-02-01")); len(got) != 1 || got[0].FinalsFrom != "2027-05-22" {
		t.Errorf("a corrected term did not replace the old one: %+v", got)
	}
	if runningOut(spring, at("2027-04-01")) || !runningOut(spring, at("2027-05-20")) {
		t.Error("running out is judged wrong")
	}
}

func TestFetchStaysOnTheCollegeSite(t *testing.T) {
	other := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { t.Error("followed a redirect off the site") }))
	defer other.Close()
	site := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/ok":
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write([]byte("hello"))
		case "/away":
			http.Redirect(w, r, other.URL, http.StatusFound)
		case "/pdf":
			w.Header().Set("Content-Type", "application/pdf")
		case "/big":
			w.Header().Set("Content-Type", "text/html")
			_, _ = w.Write(make([]byte, maxPageBytes+10))
		default:
			http.NotFound(w, r)
		}
	}))
	defer site.Close()
	base, _ := url.Parse(site.URL)
	client := newClient(base)
	if body, err := Fetch(context.Background(), client, site.URL+"/ok"); err != nil || body != "hello" {
		t.Fatalf("got %q, %v", body, err)
	}
	for _, path := range []string{"/away", "/pdf", "/big", "/missing"} {
		if _, err := Fetch(context.Background(), client, site.URL+path); err == nil {
			t.Errorf("%s should fail", path)
		}
	}
}

func TestNewNeedsHTTPS(t *testing.T) {
	for _, page := range []string{"", "http://example.edu/calendar", "file:///etc/passwd"} {
		if _, err := New(nil, page, nil, nil); err == nil {
			t.Errorf("%q was accepted", page)
		}
	}
}
