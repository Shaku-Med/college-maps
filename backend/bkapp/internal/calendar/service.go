package calendar

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	// The hosts share one database, so whichever gets there first reads the page for all of them.
	checkEvery = 20 * time.Hour
	retryAfter = 3 * time.Hour
	// How long an instance serves its own copy before looking in the database again.
	freshFor = time.Hour
	// A page that is down for an afternoon is not worth an email.
	alertAfter = 3 * 24 * time.Hour
	alertEvery = 14 * 24 * time.Hour
	maxProblem = 1500
)

type Service struct {
	pool   *pgxpool.Pool
	client *http.Client
	page   string
	logger *slog.Logger
	alert  func(ctx context.Context, problem string)

	mu       sync.Mutex
	terms    []Term
	loadedAt time.Time
}

// New reads the given https page; alert is told when it has gone wrong for days.
func New(pool *pgxpool.Pool, page string, logger *slog.Logger, alert func(ctx context.Context, problem string)) (*Service, error) {
	parsed, err := url.Parse(page)
	if err != nil || parsed.Scheme != "https" || parsed.Host == "" {
		return nil, errors.New("the calendar page must be an https address")
	}
	return &Service{pool: pool, client: newClient(parsed), page: page, logger: logger, alert: alert, terms: []Term{}}, nil
}

// Terms answers from memory and looks in the database at most once an hour. On trouble it keeps what it had.
func (s *Service) Terms(ctx context.Context) []Term {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Since(s.loadedAt) < freshFor {
		return s.terms
	}
	// The answer is shared, so one visitor hanging up must not spoil it for the rest.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	terms, err := s.stored(ctx, s.pool)
	if err != nil {
		s.logger.Warn("calendar not loaded", "error", err)
		// Try again soon, but not on every request.
		s.loadedAt = time.Now().Add(time.Minute - freshFor)
		return s.terms
	}
	s.terms, s.loadedAt = terms, time.Now()
	return s.terms
}

type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (s *Service) stored(ctx context.Context, q querier) ([]Term, error) {
	var raw []byte
	if err := q.QueryRow(ctx, `select terms from campus_calendar where id`).Scan(&raw); err != nil {
		return nil, err
	}
	terms := []Term{}
	if err := json.Unmarshal(raw, &terms); err != nil {
		return nil, fmt.Errorf("stored calendar: %w", err)
	}
	return terms, nil
}

// Refresh reads the college's page when a day has gone by since anyone did. Only database trouble is an error.
func (s *Service) Refresh(ctx context.Context) error {
	claim, err := s.pool.Exec(ctx,
		`update campus_calendar set checked_at = now() where id and (checked_at is null or checked_at < now() - $1::interval)`, checkEvery)
	if err != nil {
		return fmt.Errorf("claim calendar check: %w", err)
	}
	if claim.RowsAffected() == 0 {
		return nil
	}

	var fresh []Term
	var problems []string
	page, err := Fetch(ctx, s.client, s.page)
	if err != nil {
		s.logger.Warn("calendar page not read", "error", err)
		problems = []string{"The calendar page could not be opened."}
	} else {
		fresh, problems = Parse(page)
	}

	now := time.Now()
	terms, err := s.save(ctx, fresh, now)
	if err != nil {
		return err
	}
	if runningOut(terms, now) {
		problems = append(problems, "No semester after this one is known yet.")
	}
	s.logger.Info("calendar checked", "read", len(fresh), "known", len(terms), "problems", len(problems))
	return s.note(ctx, clip(strings.Join(problems, "\n"), maxProblem), len(fresh) == 0)
}

func (s *Service) save(ctx context.Context, fresh []Term, now time.Time) ([]Term, error) {
	var terms []Term
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `select 1 from campus_calendar where id for update`); err != nil {
			return err
		}
		stored, err := s.stored(ctx, tx)
		if err != nil {
			return err
		}
		terms = merge(stored, fresh, now)
		raw, err := json.Marshal(terms)
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `update campus_calendar set terms = $1 where id`, string(raw))
		return err
	})
	if err != nil {
		return nil, fmt.Errorf("save calendar: %w", err)
	}
	s.mu.Lock()
	s.terms, s.loadedAt = terms, time.Now()
	s.mu.Unlock()
	return terms, nil
}

// note remembers since when something is wrong, and lets one instance tell the owner once it has lasted.
func (s *Service) note(ctx context.Context, problem string, retry bool) error {
	if _, err := s.pool.Exec(ctx,
		`update campus_calendar set
		   problem = nullif($1, ''),
		   problem_since = case when $1 = '' then null else coalesce(problem_since, now()) end,
		   alerted_at = case when $1 = '' then null else alerted_at end,
		   checked_at = case when $2 then now() - $3::interval else checked_at end
		 where id`, problem, retry, checkEvery-retryAfter); err != nil {
		return fmt.Errorf("note calendar state: %w", err)
	}
	if problem == "" || s.alert == nil {
		return nil
	}
	claim, err := s.pool.Exec(ctx,
		`update campus_calendar set alerted_at = now()
		 where id and problem_since < now() - $1::interval and (alerted_at is null or alerted_at < now() - $2::interval)`,
		alertAfter, alertEvery)
	if err != nil {
		return fmt.Errorf("claim calendar alert: %w", err)
	}
	if claim.RowsAffected() == 1 {
		s.alert(ctx, problem)
	}
	return nil
}
