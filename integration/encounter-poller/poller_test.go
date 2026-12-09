package main

import (
 "bufio"
 "errors"
 "strings"
 "os"
 "path/filepath"
 "testing"
 "time"
 "github.com/skrashevich/encx-cli/encx"
)

func TestBuildSnapshotAndDiffPassedTransition(t *testing.T) {
 beforeModel:=&encx.GameModel{GameId:343,TeamId:77,Levels:[]encx.LevelSummary{{LevelId:1001,LevelNumber:1,IsPassed:false},{LevelId:1002,LevelNumber:2,IsPassed:true}}}
 afterModel:=&encx.GameModel{GameId:343,TeamId:77,Levels:[]encx.LevelSummary{{LevelId:1001,LevelNumber:1,IsPassed:true},{LevelId:1002,LevelNumber:2,IsPassed:true}}}
 before,err:=BuildSnapshot(beforeModel);if err!=nil{t.Fatal(err)};after,err:=BuildSnapshot(afterModel);if err!=nil{t.Fatal(err)}
 events,err:=Diff(before,after,time.Unix(100,0));if err!=nil{t.Fatal(err)}
 if len(events)!=1||events[0].LevelID!=1001||events[0].LevelNumber!=1||events[0].IdempotencyKey!="encounter:343:77:1001:passed"{t.Fatalf("unexpected events: %#v",events)}
}
func TestNoEventForAlreadyPassedOrUnchanged(t *testing.T) {
 a:=Snapshot{GameID:1,TeamID:2,Levels:map[int]LevelState{10:{Passed:true,Number:1},11:{Passed:false,Number:2}}}
 b:=Snapshot{GameID:1,TeamID:2,Levels:map[int]LevelState{10:{Passed:true,Number:1},11:{Passed:false,Number:2}}}
 events,err:=Diff(a,b,time.Now());if err!=nil{t.Fatal(err)};if len(events)!=0{t.Fatalf("expected no events, got %d",len(events))}
}
func TestFailsClosedOnChangedLevelSetOrTeam(t *testing.T) {
 a:=Snapshot{GameID:1,TeamID:2,Levels:map[int]LevelState{10:{Passed:false,Number:1}}}
 b:=Snapshot{GameID:1,TeamID:2,Levels:map[int]LevelState{10:{Passed:true,Number:1},11:{Passed:false,Number:2}}}
 if _,err:=Diff(a,b,time.Now());err==nil{t.Fatal("expected changed level set error")}
 b=Snapshot{GameID:1,TeamID:3,Levels:map[int]LevelState{10:{Passed:true,Number:1}}}
 if _,err:=Diff(a,b,time.Now());err==nil{t.Fatal("expected team identity error")}
}
func TestBuildSnapshotRejectsEmptyAndDuplicateLevels(t *testing.T) {
 if _,err:=BuildSnapshot(&encx.GameModel{GameId:1,TeamId:2});err!=ErrNoLevels{t.Fatalf("expected ErrNoLevels, got %v",err)}
 m:=&encx.GameModel{GameId:1,TeamId:2,Levels:[]encx.LevelSummary{{LevelId:10,LevelNumber:1},{LevelId:10,LevelNumber:2}}}
 if _,err:=BuildSnapshot(m);err==nil{t.Fatal("expected duplicate id error")}
}
func TestOutboxDeduplicatesOnRetry(t *testing.T) {
 path:=filepath.Join(t.TempDir(),"events.jsonl")
 e:=Event{EventType:"EncounterLevelPassed",GameID:343,TeamID:77,LevelID:1001,LevelNumber:1,IdempotencyKey:"encounter:343:77:1001:passed",ObservedAt:time.Unix(100,0)}
 if err:=appendOutbox(path,[]Event{e});err!=nil{t.Fatal(err)}
 if err:=appendOutbox(path,[]Event{e,e});err!=nil{t.Fatal(err)}
 f,err:=os.Open(path);if err!=nil{t.Fatal(err)};defer f.Close()
 sc:=bufio.NewScanner(f);count:=0;for sc.Scan(){count++};if err:=sc.Err();err!=nil{t.Fatal(err)}
 if count!=1{t.Fatalf("expected one durable event row, got %d",count)}
}

func TestParseMultipleAccountsAndRejectUnsafeOrDuplicateAliases(t *testing.T) {
 raw:=`[{"alias":"team-a","login":"login-a","password":"secret-a","expectedTeamId":77},{"alias":"team-b","login":"login-b","password":"secret-b","expectedTeamId":88}]`
 accounts,err:=ParseAccounts(raw,"","");if err!=nil{t.Fatal(err)}
 if len(accounts)!=2||accounts[0].Alias!="team-a"||accounts[1].ExpectedTeamID!=88{t.Fatalf("unexpected accounts: %#v",accounts)}
 if _,err:=ParseAccounts(`[{"alias":"../escape","login":"x","password":"y"}]`,"","");err==nil{t.Fatal("expected unsafe alias rejection")}
 if _,err:=ParseAccounts(`[{"alias":"same","login":"x","password":"y"},{"alias":"same","login":"z","password":"w"}]`,"","");err==nil{t.Fatal("expected duplicate alias rejection")}
}

func TestSafeReadErrorRedactsCredentialsAndBoundsOutput(t *testing.T) {
 account := AccountConfig{Alias:"team-a", Login:"private-login", Password:"private-password"}
 err := errors.New("HTTP 403 for private-login with private-password")
 got := safeReadError(err, account)
 if strings.Contains(got, account.Login) || strings.Contains(got, account.Password) {
  t.Fatalf("credentials leaked in diagnostic: %s", got)
 }
 if !strings.Contains(got, "[REDACTED]") { t.Fatalf("expected redaction marker: %s", got) }
 long := safeReadError(errors.New(strings.Repeat("x", 1000)), account)
 if len(long) > 720 { t.Fatalf("diagnostic was not bounded: %d", len(long)) }
}
