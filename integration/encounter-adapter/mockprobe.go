package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"time"

	"github.com/skrashevich/encx-cli/encx"
)

func fail(format string, args ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", args...)
	os.Exit(1)
}

func main() {
	if len(os.Args) != 3 {
		fail("usage: mockprobe <before.json> <after.json>")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	client := encx.New("127.0.0.1:18080", encx.WithHTTP(), encx.WithEngine(encx.EngineLegacy))
	login, err := client.Login(ctx, "adapter-demo", "adapter-demo")
	if err != nil {
		fail("mock login failed: %v", err)
	}
	if login.Error != 0 {
		fail("mock login rejected: error=%d message=%s", login.Error, login.Message)
	}

	before, err := client.GetGameModel(ctx, 424242)
	if err != nil {
		fail("initial state failed: %v", err)
	}
	if before.GameId != 424242 || before.TeamId != 5150 || before.Level == nil {
		fail("unexpected initial mock state: game=%d team=%d currentLevelNil=%t", before.GameId, before.TeamId, before.Level == nil)
	}
	if len(before.Levels) == 0 {
		fail("mock did not return level summaries")
	}

	if err := writeJSON(os.Args[1], before); err != nil {
		fail("write before snapshot: %v", err)
	}

	after, err := client.SendCode(ctx, 424242, before.Level.LevelId, before.Level.Number, "CODE-1")
	if err != nil {
		fail("mock code submission failed: %v", err)
	}
	if after.GameId != before.GameId || after.TeamId != before.TeamId {
		fail("identity changed after code submission")
	}
	if err := writeJSON(os.Args[2], after); err != nil {
		fail("write after snapshot: %v", err)
	}

	passed := false
	for _, level := range after.Levels {
		if level.LevelId == before.Level.LevelId && level.IsPassed {
			passed = true
		}
	}
	if !passed {
		fail("mock response did not preserve passed state in Levels summary; inspect snapshots")
	}

	fmt.Printf("MOCK_OK game=%d team=%d level=%d summaries=%d passed=true\n",
		after.GameId, after.TeamId, before.Level.LevelId, len(after.Levels))
}

func writeJSON(path string, value any) error {
	file, err := os.Create(path)
	if err != nil {
		return err
	}
	defer file.Close()
	encoder := json.NewEncoder(file)
	encoder.SetIndent("", "  ")
	return encoder.Encode(value)
}
