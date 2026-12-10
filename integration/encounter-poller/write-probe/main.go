package main

import (
	"context"
	"fmt"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/skrashevich/encx-cli/encx"
)

const (
	targetGameID = 83319
	targetLevel  = 1
	marker       = "[INTEGRATION TEST — TEMPORARY — SAFE TO DELETE]"
)

func mustIDs(ctx context.Context, c *encx.Client) []int {
	ids, err := c.AdminGetTaskIds(ctx, targetGameID, targetLevel)
	if err != nil { panic(fmt.Errorf("read task IDs: %w", err)) }
	sort.Ints(ids)
	return ids
}

func contains(ids []int, id int) bool {
	for _, v := range ids { if v == id { return true } }
	return false
}

func main() {
	if os.Getenv("ENCOUNTER_DOMAIN") != "tech.en.cx" {
		fmt.Fprintln(os.Stderr, "SAFETY STOP: domain must be exactly tech.en.cx"); os.Exit(2)
	}
	if os.Getenv("ENCOUNTER_GAME_ID") != "83319" {
		fmt.Fprintln(os.Stderr, "SAFETY STOP: game ID must be exactly 83319"); os.Exit(2)
	}
	login, password := strings.TrimSpace(os.Getenv("ENCOUNTER_AUTHOR_LOGIN")), os.Getenv("ENCOUNTER_AUTHOR_PASSWORD")
	if login == "" || password == "" { fmt.Fprintln(os.Stderr, "missing Encounter author credentials"); os.Exit(2) }

	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Minute)
	defer cancel()
	c := encx.New("tech.en.cx", encx.WithTimeout(25*time.Second))
	resp, err := c.Login(ctx, login, password)
	if err != nil || resp == nil || resp.Error != 0 {
		fmt.Fprintf(os.Stderr, "login failed (response error=%v)\n", err); os.Exit(1)
	}
	games, err := c.AdminGetGames(ctx)
	if err != nil { fmt.Fprintf(os.Stderr, "cannot enumerate organiser games: %v\n", err); os.Exit(1) }
	found := false
	for _, g := range games { if g.ID == targetGameID { found = true; break } }
	if !found { fmt.Fprintln(os.Stderr, "SAFETY STOP: game 83319 is not in organiser game list"); os.Exit(1) }
	levels, err := c.AdminGetLevels(ctx, targetGameID)
	if err != nil { fmt.Fprintf(os.Stderr, "cannot read test game levels: %v\n", err); os.Exit(1) }
	levelOK := false
	for _, l := range levels { if l.Number == targetLevel && l.ID == 1591255 { levelOK = true } }
	if !levelOK { fmt.Fprintln(os.Stderr, "SAFETY STOP: level 1 does not match expected ID 1591255"); os.Exit(1) }

	before := mustIDs(ctx, c)
	text := marker + "\nПроверка двусторонней связи Encounter. Тестовая запись будет удалена автоматически."
	createErr := c.AdminCreateTask(ctx, targetGameID, targetLevel, encx.AdminTask{Text:text, ReplaceNl:true})
	after := mustIDs(ctx, c)
	var created []int
	for _, id := range after { if !contains(before, id) { created = append(created, id) } }

	// Clean up only newly-created tasks whose full text exactly matches this probe marker.
	var matching []int
	for _, id := range created {
		task, readErr := c.AdminGetTask(ctx, targetGameID, targetLevel, id)
		if readErr == nil && task != nil && task.Text == text { matching = append(matching, id) }
	}
	if len(matching) != 1 {
		for _, id := range matching { _ = c.AdminDeleteTask(ctx, targetGameID, targetLevel, id) }
		fmt.Fprintf(os.Stderr, "PROBE_FAILED: expected exactly one matching new task; found=%d create_error=%v\n", len(matching), createErr)
		os.Exit(1)
	}

	taskID := matching[0]
	task, readErr := c.AdminGetTask(ctx, targetGameID, targetLevel, taskID)
	if readErr != nil || task == nil || task.Text != text {
		delErr := c.AdminDeleteTask(ctx, targetGameID, targetLevel, taskID)
		fmt.Fprintf(os.Stderr, "READBACK_FAILED: read_error=%v cleanup_error=%v\n", readErr, delErr)
		os.Exit(1)
	}
	if err := c.AdminDeleteTask(ctx, targetGameID, targetLevel, taskID); err != nil {
		fmt.Fprintf(os.Stderr, "CLEANUP_FAILED: task_id=%d error=%v\n", taskID, err)
		os.Exit(1)
	}
	finalIDs := mustIDs(ctx, c)
	if len(finalIDs) != len(before) {
		fmt.Fprintf(os.Stderr, "VERIFY_CLEANUP_FAILED: before=%v after=%v\n", before, finalIDs)
		os.Exit(1)
	}
	for _, id := range before { if !contains(finalIDs, id) { fmt.Fprintf(os.Stderr, "VERIFY_CLEANUP_FAILED: original task %d missing\n", id); os.Exit(1) } }

	fmt.Printf("WRITE_PROBE_OK domain=tech.en.cx game=%d level_id=1591255 task_id=%d created=true readback=true deleted=true original_tasks_preserved=%d create_error=%v\n", targetGameID, taskID, len(before), createErr)
}
