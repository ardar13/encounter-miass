package main

import (
  "context"
  "crypto/sha256"
  "encoding/hex"
  "encoding/json"
  "errors"
  "fmt"
  "os"
  "path/filepath"
  "sort"
  "strconv"
  "time"

  "github.com/skrashevich/encx-cli/encx"
)

type Snapshot struct {
  GameID int `json:"gameId"`
  TeamID int `json:"teamId"`
  Levels map[int]bool `json:"levels"`
  UpdatedAt time.Time `json:"updatedAt"`
}

type Event struct {
  EventType string `json:"eventType"`
  Source string `json:"source"`
  GameID int `json:"gameId"`
  TeamID int `json:"teamId"`
  LevelID int `json:"levelId"`
  LevelNumber int `json:"levelNumber"`
  IdempotencyKey string `json:"idempotencyKey"`
  ObservedAt time.Time `json:"observedAt"`
}

func BuildSnapshot(m *encx.GameModel) (Snapshot, error) {
  if m == nil || m.GameId <= 0 || m.TeamId <= 0 { return Snapshot{}, errors.New("invalid or empty Encounter GameModel") }
  s := Snapshot{GameID:m.GameId, TeamID:m.TeamId, Levels:map[int]bool{}, UpdatedAt:time.Now().UTC()}
  for _, l := range m.Levels {
    if l.LevelId <= 0 || l.LevelNumber <= 0 { return Snapshot{}, fmt.Errorf("invalid level identity: id=%d number=%d", l.LevelId, l.LevelNumber) }
    if _, exists := s.Levels[l.LevelId]; exists { return Snapshot{}, fmt.Errorf("duplicate level id %d", l.LevelId) }
    s.Levels[l.LevelId] = l.IsPassed
  }
  if len(s.Levels)==0 { return Snapshot{}, errors.New("Encounter returned no levels; refusing to baseline") }
  return s,nil
}

func Diff(before, after Snapshot, now time.Time) ([]Event,error) {
  if before.GameID != after.GameID || before.TeamID != after.TeamID { return nil, errors.New("Encounter game/team identity changed") }
  if len(before.Levels) != len(after.Levels) { return nil, errors.New("level set changed; re-baseline required") }
  ids:=make([]int,0,len(after.Levels)); for id:=range after.Levels { ids=append(ids,id) }; sort.Ints(ids)
  events:=[]Event{}
  for _,id:=range ids {
    old,ok:=before.Levels[id]; if !ok { return nil,fmt.Errorf("new level %d; re-baseline required",id) }
    current:=after.Levels[id]
    if !old && current {
      sum:=sha256.Sum256([]byte(fmt.Sprintf("encounter:%d:%d:%d:passed",after.GameID,after.TeamID,id)))
      _=sum
      events=append(events,Event{EventType:"EncounterLevelPassed",Source:"encounter-readonly-poller",GameID:after.GameID,TeamID:after.TeamID,LevelID:id,IdempotencyKey:fmt.Sprintf("encounter:%d:%d:%d:passed",after.GameID,after.TeamID,id),ObservedAt:now.UTC()})
    }
  }
  return events,nil
}

func readSnapshot(path string) (*Snapshot,error) {
  b,err:=os.ReadFile(path); if errors.Is(err,os.ErrNotExist) { return nil,nil }; if err!=nil{return nil,err}
  var s Snapshot; if err=json.Unmarshal(b,&s);err!=nil{return nil,fmt.Errorf("decode state: %w",err)}
  if s.GameID<=0 || s.TeamID<=0 || len(s.Levels)==0 { return nil,errors.New("stored state is incomplete; manual recovery required") }
  return &s,nil
}

func writeSnapshot(path string,s Snapshot) error {
  if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err}
  b,err:=json.MarshalIndent(s,"","  ");if err!=nil{return err}
  tmp:=path+".tmp"; if err=os.WriteFile(tmp,b,0600);err!=nil{return err}
  return os.Rename(tmp,path)
}

func appendOutbox(path string,events []Event) error {
  if len(events)==0{return nil}; if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err}
  f,err:=os.OpenFile(path,os.O_CREATE|os.O_APPEND|os.O_WRONLY,0600);if err!=nil{return err};defer f.Close()
  enc:=json.NewEncoder(f);for _,e:=range events {if err:=enc.Encode(e);err!=nil{return err}};return f.Sync()
}

func env(key string) string { return os.Getenv(key) }

func run(ctx context.Context) error {
  domain,login,password:=env("ENCOUNTER_DOMAIN"),env("ENCOUNTER_LOGIN"),env("ENCOUNTER_PASSWORD")
  gameRaw:=env("ENCOUNTER_GAME_ID"); if domain==""||login==""||password==""||gameRaw=="" { return errors.New("set ENCOUNTER_DOMAIN, ENCOUNTER_LOGIN, ENCOUNTER_PASSWORD and ENCOUNTER_GAME_ID") }
  gameID,err:=strconv.Atoi(gameRaw);if err!=nil||gameID<=0{return errors.New("ENCOUNTER_GAME_ID must be a positive integer")}
  interval:=30*time.Second; if v:=env("POLL_INTERVAL");v!="" { interval,err=time.ParseDuration(v);if err!=nil||interval<15*time.Second{return errors.New("POLL_INTERVAL must be at least 15s")}}
  statePath:=env("STATE_FILE");if statePath==""{statePath="./data/encounter-state.json"};outboxPath:=env("OUTBOX_FILE");if outboxPath==""{outboxPath="./data/encounter-outbox.jsonl"}
  client:=encx.New(domain,encx.WithTimeout(20*time.Second))
  authCtx,cancel:=context.WithTimeout(ctx,30*time.Second);defer cancel()
  loginResult,err:=client.Login(authCtx,login,password);if err!=nil{return fmt.Errorf("Encounter login failed: %w",err)};if loginResult==nil||loginResult.Error!=0{return errors.New("Encounter rejected login or requires additional verification; poller stopped")}
  previous,err:=readSnapshot(statePath);if err!=nil{return err}
  ticker:=time.NewTicker(interval);defer ticker.Stop()
  poll:=func() error {
    callCtx,cancel:=context.WithTimeout(ctx,20*time.Second);defer cancel()
    model,err:=client.GetGameModel(callCtx,gameID);if err!=nil{return fmt.Errorf("read-only GameModel request failed: %w",err)}
    current,err:=BuildSnapshot(model);if err!=nil{return err};if current.GameID!=gameID{return fmt.Errorf("requested game %d but Encounter returned %d",gameID,current.GameID)}
    if previous==nil { if err:=writeSnapshot(statePath,current);err!=nil{return err};previous=&current;fmt.Printf("baseline saved: game=%d team=%d levels=%d; no historical rewards emitted\n",current.GameID,current.TeamID,len(current.Levels));return nil }
    events,err:=Diff(*previous,current,time.Now());if err!=nil{return err}
    if err:=appendOutbox(outboxPath,events);err!=nil{return fmt.Errorf("persist outbox: %w",err)}
    if err:=writeSnapshot(statePath,current);err!=nil{return fmt.Errorf("persist snapshot: %w",err)}
    previous=&current
    for _,e:=range events {fmt.Printf("new passed level recorded locally: game=%d team=%d level=%d key=%s\n",e.GameID,e.TeamID,e.LevelID,e.IdempotencyKey)}
    return nil
  }
  if err:=poll();err!=nil{return err}
  for {select {case <-ctx.Done():return nil;case <-ticker.C:if err:=poll();err!=nil{return err}}}
}

func main(){ctx:=context.Background();if err:=run(ctx);err!=nil{fmt.Fprintln(os.Stderr,err);os.Exit(1)}}