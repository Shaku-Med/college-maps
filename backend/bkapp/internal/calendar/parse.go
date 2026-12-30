package calendar

import (
	"fmt"
	"html"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var (
	headingPattern = regexp.MustCompile(`(?is)<h[1-6][^>]*>(.*?)</h[1-6]>`)
	termPattern    = regexp.MustCompile(`(?i)^(fall|winter|spring|summer)\s+(20\d{2})\s+academic calendar$`)
	tablePattern   = regexp.MustCompile(`(?is)<table[^>]*>.*?</table>`)
	rowPattern     = regexp.MustCompile(`(?is)<tr[^>]*>(.*?)</tr>`)
	cellPattern    = regexp.MustCompile(`(?is)<t[hd](?:\s[^>]*)?>(.*?)</t[hd]>`)
	tagPattern     = regexp.MustCompile(`(?s)<[^>]*>`)

	datePattern = regexp.MustCompile(`(?i)^([a-z]{3,9})\.? (\d{1,2})(?:, (\d{4}))?(?: ?- ?(?:([a-z]{3,9})\.? )?(\d{1,2})(?:, (\d{4}))?)?$`)
	dayPattern  = regexp.MustCompile(`(?i)\b(mon|tues|wednes|thurs|fri|satur|sun)day\b`)

	startPattern  = regexp.MustCompile(`(?i)\bclasses begin\b|\bfirst day of classes\b`)
	endPattern    = regexp.MustCompile(`(?i)\b(?:end|last day) of (?:the )?(?:fall|winter|spring|summer)\b`)
	finalsPattern = regexp.MustCompile(`(?i)\bfinal exam(?:s|ination|inations)?\b`)
	offPattern    = regexp.MustCompile(`(?i)\b(?:college|campus) (?:is |will be )?closed\b|\bno classes\b|\bclasses (?:do|will) not meet\b|\bclasses are (?:canceled|cancelled)\b`)
	// "No classes after 4pm" still has morning classes, and an alarm that rings beats one that does not.
	partDayPattern = regexp.MustCompile(`(?i)\bno (?:evening|night|morning|weekend) classes\b|\bno classes[^.]*\b(?:after|before|until|starting at|beginning at) \d`)
	closedPattern  = regexp.MustCompile(`(?i)\bclosed\b`)
	recessPattern  = regexp.MustCompile(`(?i)\b(fall|winter|spring|thanksgiving) (recess|break)\b`)
	followsPattern = regexp.MustCompile(`(?i)\bfollow(?:s|ing)?\b(?: an?| the)? (mon|tues|wednes|thurs|fri|satur|sun)day(?:'s)?(?: class)? schedule`)

	months = map[string]time.Month{"jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6, "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
)

func plainText(fragment string) string {
	text := html.UnescapeString(tagPattern.ReplaceAllString(fragment, " "))
	text = strings.NewReplacer("\u2013", "-", "\u2014", "-", "\u2011", "-", "\u2019", "'", "\u00a0", " ", "\u200b", "").Replace(text)
	return strings.Join(strings.Fields(text), " ")
}

func title(word string) string {
	word = strings.ToLower(word)
	return strings.ToUpper(word[:1]) + word[1:]
}

// Parse reads every semester on the college's page. Whatever it is not sure of comes back as a problem instead of a guess.
func Parse(page string) (terms []Term, problems []string) {
	page = strings.ToValidUTF8(page, "-")
	type section struct {
		season string
		year   int
		from   int
		to     int
	}
	var sections []section
	for _, at := range headingPattern.FindAllStringSubmatchIndex(page, -1) {
		found := termPattern.FindStringSubmatch(plainText(page[at[2]:at[3]]))
		if n := len(sections); n > 0 && sections[n-1].to == 0 {
			sections[n-1].to = at[0]
		}
		if found == nil {
			continue
		}
		year, _ := strconv.Atoi(found[2])
		sections = append(sections, section{season: strings.ToLower(found[1]), year: year, from: at[1]})
	}
	if n := len(sections); n > 0 && sections[n-1].to == 0 {
		sections[n-1].to = len(page)
	}
	if len(sections) == 0 {
		return nil, []string{"No semester was found on the page. Its layout may have changed."}
	}

	seen := map[string]bool{}
	for _, s := range sections {
		tables := tablePattern.FindAllString(page[s.from:s.to], -1)
		// The tables after a regular semester's first one are its seven week halves. Summer is only made of parts.
		if s.season != "summer" && len(tables) > 1 {
			tables = tables[:1]
		}
		term, notes := readTerm(s.season, s.year, strings.Join(tables, "\n"))
		problems = append(problems, notes...)
		if err := term.validate(); err != nil {
			problems = append(problems, "Skipped a semester: "+err.Error()+".")
			continue
		}
		if seen[term.ID] {
			problems = append(problems, term.Name+" is on the page twice.")
			continue
		}
		seen[term.ID] = true
		terms = append(terms, term)
	}
	return terms, problems
}

func readTerm(season string, year int, tables string) (Term, []string) {
	term := Term{
		ID:      fmt.Sprintf("%d-%s", year, season),
		Name:    fmt.Sprintf("%s %d", title(season), year),
		Short:   season == "winter" || season == "summer",
		Off:     []DayOff{},
		Follows: []Swap{},
	}
	var problems []string
	offs := map[string]bool{}
	swaps := map[string]bool{}
	var lastFinal string

	for _, row := range rowPattern.FindAllStringSubmatch(tables, -1) {
		cells := cellPattern.FindAllStringSubmatch(row[1], -1)
		if len(cells) < 3 {
			continue
		}
		event := plainText(cells[2][1])
		isStart := startPattern.MatchString(event)
		isEnd := endPattern.MatchString(event)
		isFinals := finalsPattern.MatchString(event)
		isOff := offPattern.MatchString(event) && !partDayPattern.MatchString(event)
		follows := followsPattern.FindStringSubmatch(event)
		if !isStart && !isEnd && !isFinals && !isOff && follows == nil {
			continue
		}

		when := plainText(cells[0][1])
		from, to, err := readDates(when, plainText(cells[1][1]), year)
		if err != nil {
			problems = append(problems, fmt.Sprintf("%s: skipped %q, %s.", term.Name, clip(when, 40), err))
			continue
		}
		if isStart && (term.Start == "" || from < term.Start) {
			term.Start = from
		}
		if isEnd && to > term.End {
			term.End = to
		}
		if isFinals {
			if term.FinalsFrom == "" || from < term.FinalsFrom {
				term.FinalsFrom = from
			}
			lastFinal = max(lastFinal, to)
		}
		if isOff && !offs[from] {
			offs[from] = true
			off := DayOff{From: from, To: to}
			if recess := recessPattern.FindStringSubmatch(event); recess != nil {
				off.Name = title(recess[1]) + " " + title(recess[2])
			} else if closedPattern.MatchString(event) {
				off.Name = "College closed"
			}
			term.Off = append(term.Off, off)
		}
		if follows != nil && !swaps[from] {
			swaps[from] = true
			term.Follows = append(term.Follows, Swap{Date: from, Day: strings.ToLower(follows[1])[:3]})
		}
	}
	if term.End == "" {
		term.End = lastFinal
	}
	term.trim()
	return term, problems
}

// trim drops what falls outside the term, like the holidays the college lists after it ends.
func (t *Term) trim() {
	off := t.Off[:0]
	for _, day := range t.Off {
		if day.To < t.Start || day.From > t.End {
			continue
		}
		day.From, day.To = max(day.From, t.Start), min(day.To, t.End)
		off = append(off, day)
	}
	t.Off = off
	follows := t.Follows[:0]
	for _, swap := range t.Follows {
		if swap.Date >= t.Start && swap.Date <= t.End {
			follows = append(follows, swap)
		}
	}
	t.Follows = follows
	if t.FinalsFrom < t.Start || t.FinalsFrom > t.End {
		t.FinalsFrom = ""
	}
}

// readDates reads "April 21-29" next to "Wednesday-Thursday". The page rarely prints the year, so the weekday settles it,
// and a date whose weekday fits no nearby year is a typo that nobody should be woken up by.
func readDates(when, days string, year int) (from, to string, err error) {
	parts := datePattern.FindStringSubmatch(when)
	if parts == nil {
		return "", "", fmt.Errorf("the date could not be read")
	}
	firstMonth, ok := months[strings.ToLower(parts[1][:3])]
	if !ok {
		return "", "", fmt.Errorf("the month could not be read")
	}
	firstDay, _ := strconv.Atoi(parts[2])
	lastMonth, lastDay := firstMonth, firstDay
	if parts[5] != "" {
		lastDay, _ = strconv.Atoi(parts[5])
		if parts[4] != "" {
			if lastMonth, ok = months[strings.ToLower(parts[4][:3])]; !ok {
				return "", "", fmt.Errorf("the month could not be read")
			}
		}
	}
	printed := dayPattern.FindAllStringSubmatch(days, -1)
	if len(printed) == 0 {
		return "", "", fmt.Errorf("it has no weekday to check it against")
	}

	years := []int{year, year - 1, year + 1}
	if parts[3] != "" {
		given, _ := strconv.Atoi(parts[3])
		if given < year-1 || given > year+1 {
			return "", "", fmt.Errorf("the year does not fit")
		}
		years = []int{given}
	}
	for _, y := range years {
		first, ok := realDate(y, firstMonth, firstDay)
		if !ok || !sameWeekday(first, printed[0][1]) {
			continue
		}
		endYear := y
		if lastMonth < firstMonth {
			endYear++
		}
		last, ok := realDate(endYear, lastMonth, lastDay)
		if !ok || last.Before(first) || last.Sub(first) > 31*24*time.Hour {
			continue
		}
		if parts[5] != "" && !sameWeekday(last, printed[len(printed)-1][1]) {
			continue
		}
		return first.Format(time.DateOnly), last.Format(time.DateOnly), nil
	}
	return "", "", fmt.Errorf("the weekday does not match the date")
}

func realDate(year int, month time.Month, day int) (time.Time, bool) {
	date := time.Date(year, month, day, 0, 0, 0, 0, time.UTC)
	return date, date.Month() == month && date.Day() == day
}

func sameWeekday(date time.Time, printed string) bool {
	return strings.EqualFold(date.Weekday().String(), printed+"day")
}

func clip(text string, max int) string {
	if runes := []rune(text); len(runes) > max {
		return string(runes[:max])
	}
	return text
}
