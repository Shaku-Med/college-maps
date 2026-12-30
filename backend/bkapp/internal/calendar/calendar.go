// Package calendar keeps the college's semester dates current by reading its public calendar page once a day.
package calendar

import (
	"fmt"
	"regexp"
	"sort"
	"time"
)

// Term is one semester. Dates are "2027-01-28" text, which also sorts in date order.
type Term struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Start string `json:"start"`
	// End is the last day, finals included.
	End        string `json:"end"`
	FinalsFrom string `json:"finalsFrom,omitempty"`
	// Short is a winter or summer session.
	Short   bool     `json:"short"`
	Off     []DayOff `json:"off"`
	Follows []Swap   `json:"follows"`
}

type DayOff struct {
	From string `json:"from"`
	To   string `json:"to"`
	Name string `json:"name,omitempty"`
}

// Swap is a day that runs another weekday's classes.
type Swap struct {
	Date string `json:"date"`
	Day  string `json:"day"`
}

const (
	maxTerms   = 30
	maxDaysOff = 60
	maxSwaps   = 20
	// Classes saved for a past semester still point at it, so it stays a good while after it ends.
	keepPastDays = 400
	// A regular semester with fewer days off than this was misread, not generous.
	minDaysOff = 3
)

var (
	idPattern   = regexp.MustCompile(`^(\d{4})-(fall|winter|spring|summer)$`)
	namePattern = regexp.MustCompile(`^[A-Z][A-Za-z ]{0,38}$`)
	weekdays    = map[string]bool{"mon": true, "tue": true, "wed": true, "thu": true, "fri": true, "sat": true, "sun": true}
	// How long each kind of term can sensibly be, in days.
	lengths = map[string][2]int{"fall": {90, 150}, "spring": {90, 150}, "winter": {10, 45}, "summer": {20, 120}}
	// Which months each can start in.
	starts = map[string][2]time.Month{"fall": {time.August, time.September}, "winter": {time.December, time.January}, "spring": {time.January, time.February}, "summer": {time.May, time.July}}
)

func parseDay(day string) (time.Time, error) {
	return time.Parse(time.DateOnly, day)
}

// validate refuses a term that does not look like a real semester, so a page that changed shape cannot reach students.
func (t Term) validate() error {
	id := idPattern.FindStringSubmatch(t.ID)
	if id == nil {
		return fmt.Errorf("%q is not a term id", t.ID)
	}
	season := id[2]
	if !regexp.MustCompile(`^(Fall|Winter|Spring|Summer) \d{4}$`).MatchString(t.Name) {
		return fmt.Errorf("%s has an odd name", t.ID)
	}
	start, err := parseDay(t.Start)
	if err != nil {
		return fmt.Errorf("%s has no first day of classes", t.Name)
	}
	end, err := parseDay(t.End)
	if err != nil {
		return fmt.Errorf("%s has no last day", t.Name)
	}
	if days, limits := int(end.Sub(start).Hours()/24), lengths[season]; days < limits[0] || days > limits[1] {
		return fmt.Errorf("%s would last %d days", t.Name, days)
	}
	if months := starts[season]; start.Month() != months[0] && start.Month() != months[1] && (season != "summer" || start.Month() != time.June) {
		return fmt.Errorf("%s would start in %s", t.Name, start.Month())
	}
	inside := func(day string) bool {
		_, err := parseDay(day)
		return err == nil && day >= t.Start && day <= t.End
	}
	if t.FinalsFrom != "" && !inside(t.FinalsFrom) {
		return fmt.Errorf("%s has finals outside the term", t.Name)
	}
	if len(t.Off) > maxDaysOff || len(t.Follows) > maxSwaps {
		return fmt.Errorf("%s has too many special days", t.Name)
	}
	if t.Short != (season == "winter" || season == "summer") {
		return fmt.Errorf("%s has the wrong length mark", t.Name)
	}
	if !t.Short && len(t.Off) < minDaysOff {
		return fmt.Errorf("%s has only %d days off", t.Name, len(t.Off))
	}
	for _, off := range t.Off {
		if !inside(off.From) || !inside(off.To) || off.To < off.From || (off.Name != "" && !namePattern.MatchString(off.Name)) {
			return fmt.Errorf("%s has a day off that makes no sense", t.Name)
		}
	}
	for _, swap := range t.Follows {
		if !inside(swap.Date) || !weekdays[swap.Day] {
			return fmt.Errorf("%s has a swapped day that makes no sense", t.Name)
		}
	}
	return nil
}

// merge puts freshly read terms over the stored ones. The college takes past terms off the page, so those are kept for a while.
func merge(stored, fresh []Term, now time.Time) []Term {
	cutoff := now.AddDate(0, 0, -keepPastDays).Format(time.DateOnly)
	byID := map[string]Term{}
	for _, term := range stored {
		if term.End >= cutoff && term.validate() == nil {
			byID[term.ID] = term
		}
	}
	for _, term := range fresh {
		byID[term.ID] = term
	}
	out := make([]Term, 0, len(byID))
	for _, term := range byID {
		out = append(out, term)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Start < out[j].Start })
	if len(out) > maxTerms {
		out = out[len(out)-maxTerms:]
	}
	return out
}

// runningOut says so when no regular semester is known past the next couple of weeks.
func runningOut(terms []Term, now time.Time) bool {
	soon := now.AddDate(0, 0, 14).Format(time.DateOnly)
	for _, term := range terms {
		if !term.Short && term.End > soon {
			return false
		}
	}
	return true
}
