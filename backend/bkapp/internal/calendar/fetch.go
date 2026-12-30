package calendar

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const (
	fetchTimeout = 20 * time.Second
	maxPageBytes = 4 << 20
	userAgent    = "CampusCalendarReader/1.0"
)

func newClient(page *url.URL) *http.Client {
	return &http.Client{
		Timeout: fetchTimeout,
		// The page may move around its own site, but never send the server anywhere else.
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > 3 || req.URL.Scheme != page.Scheme || req.URL.Host != page.Host {
				return errors.New("refused a redirect off the college site")
			}
			return nil
		},
	}
}

// Fetch downloads the college's calendar page.
func Fetch(ctx context.Context, client *http.Client, page string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, page, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", userAgent)
	req.Header.Set("Accept", "text/html")
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("the page answered %d", res.StatusCode)
	}
	if kind := res.Header.Get("Content-Type"); !strings.HasPrefix(strings.ToLower(kind), "text/html") {
		return "", errors.New("the page is not HTML")
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, maxPageBytes+1))
	if err != nil {
		return "", err
	}
	if len(body) > maxPageBytes {
		return "", errors.New("the page is too big")
	}
	return string(body), nil
}

// Read fetches the page and reads its semesters, for the owner's check command.
func Read(ctx context.Context, page string) ([]Term, []string, error) {
	parsed, err := url.Parse(page)
	if err != nil {
		return nil, nil, err
	}
	body, err := Fetch(ctx, newClient(parsed), page)
	if err != nil {
		return nil, nil, err
	}
	terms, problems := Parse(body)
	return terms, problems, nil
}
