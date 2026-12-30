// Command calendar, owner only: go run ./cmd/calendar [-json]. Reads the college's page and prints what the apps would get. Changes nothing.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"time"

	"csimap/bkapp/internal/calendar"
	"csimap/bkapp/internal/campus"
)

func main() {
	asJSON := flag.Bool("json", false, "print what GET /v1/calendar would answer")
	flag.Parse()
	if err := run(*asJSON); err != nil {
		fmt.Fprintln(os.Stderr, "calendar:", err)
		os.Exit(1)
	}
}

func run(asJSON bool) error {
	site, err := campus.Load()
	if err != nil {
		return err
	}
	if site.CalendarURL == "" {
		return fmt.Errorf("campus.json has no calendar.url")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	terms, problems, err := calendar.Read(ctx, site.CalendarURL)
	if err != nil {
		return err
	}
	if asJSON {
		return json.NewEncoder(os.Stdout).Encode(map[string]any{"terms": terms})
	}
	for _, term := range terms {
		fmt.Printf("%s: %s to %s, finals from %s\n", term.Name, term.Start, term.End, term.FinalsFrom)
		for _, off := range term.Off {
			fmt.Printf("  no classes %s to %s  %s\n", off.From, off.To, off.Name)
		}
		for _, swap := range term.Follows {
			fmt.Printf("  %s runs %s classes\n", swap.Date, swap.Day)
		}
	}
	for _, problem := range problems {
		fmt.Println("!", problem)
	}
	return nil
}
