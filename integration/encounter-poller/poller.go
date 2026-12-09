package main

import (
 "bufio"
 "context"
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

var ErrNoLevels = errors.New("Encounter has not exposed levels yet")
var ErrTemporaryRead = errors.New("temporary Encounter read failure")

type LevelState struct { Passed bool `json:"passed"`; Number int `json:"number"` }
type Snapshot struct { GameID int `json:"gameId"`; TeamID int `json:"teamId"`; Levels map[int]LevelState `json:"levels"`; UpdatedAt time.Time `json:"updatedAt"` }
type Event struct { EventType string `json:"eventType"`; Source string `json:"source"`; GameID int `json:"gameId"`; TeamID int `json:"teamId"`; LevelID int `json:"levelId"`; LevelNumber int `json:"levelNumber"`; IdempotencyKey string `json:"idempotencyKey"`; ObservedAt time.Time `json:"observedAt"` }

func BuildSnapshot(m *encx.GameModel) (Snapshot,error) {
 if m==nil||m.GameId<=0||m.TeamId<=0{return Snapshot{},errors.New("invalid or empty Encounter GameModel")}
 if len(m.Levels)==0{return Snapshot{},ErrNoLevels}
 s:=Snapshot{GameID:m.GameId,TeamID:m.TeamId,Levels:map[int]LevelState{},UpdatedAt:time.Now().UTC()}
 for _,l:=range m.Levels {if l.LevelId<=0||l.LevelNumber<=0{return Snapshot{},fmt.Errorf("invalid level identity: id=%d number=%d",l.LevelId,l.LevelNumber)};if _,ok:=s.Levels[l.LevelId];ok{return Snapshot{},fmt.Errorf("duplicate level id %d",l.LevelId)};s.Levels[l.LevelId]=LevelState{Passed:l.IsPassed,Number:l.LevelNumber}}
 return s,nil
}
func Diff(before,after Snapshot,now time.Time)([]Event,error){
 if before.GameID!=after.GameID||before.TeamID!=after.TeamID{return nil,errors.New("Encounter game/team identity changed")}
 if len(before.Levels)!=len(after.Levels){return nil,errors.New("level set changed; re-baseline required")}
 ids:=make([]int,0,len(after.Levels));for id:=range after.Levels{ids=append(ids,id)};sort.Ints(ids);events:=[]Event{}
 for _,id:=range ids {old,ok:=before.Levels[id];if !ok{return nil,fmt.Errorf("new level %d; re-baseline required",id)};cur:=after.Levels[id];if old.Number!=cur.Number{return nil,fmt.Errorf("level %d number changed; re-baseline required",id)};if !old.Passed&&cur.Passed{events=append(events,Event{EventType:"EncounterLevelPassed",Source:"encounter-readonly-poller",GameID:after.GameID,TeamID:after.TeamID,LevelID:id,LevelNumber:cur.Number,IdempotencyKey:fmt.Sprintf("encounter:%d:%d:%d:passed",after.GameID,after.TeamID,id),ObservedAt:now.UTC()})}}
 return events,nil
}
func readSnapshot(path string)(*Snapshot,error){b,err:=os.ReadFile(path);if errors.Is(err,os.ErrNotExist){return nil,nil};if err!=nil{return nil,err};var s Snapshot;if err=json.Unmarshal(b,&s);err!=nil{return nil,fmt.Errorf("decode state: %w",err)};if s.GameID<=0||s.TeamID<=0||len(s.Levels)==0{return nil,errors.New("stored state is incomplete; manual recovery required")};return &s,nil}
func writeSnapshot(path string,s Snapshot)error{if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err};b,err:=json.MarshalIndent(s,"","  ");if err!=nil{return err};tmp:=path+".tmp";if err=os.WriteFile(tmp,b,0600);err!=nil{return err};return os.Rename(tmp,path)}
// Deterministic keys prevent duplicate local outbox rows if the outbox write succeeds but snapshot persistence fails.
func appendOutbox(path string,events []Event)error{
 if len(events)==0{return nil};if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err};seen:=map[string]bool{}
 if f,err:=os.Open(path);err==nil{sc:=bufio.NewScanner(f);for sc.Scan(){var old Event;if e:=json.Unmarshal(sc.Bytes(),&old);e!=nil{f.Close();return fmt.Errorf("decode existing outbox: %w",e)};if old.IdempotencyKey!=""{seen[old.IdempotencyKey]=true}};scanErr:=sc.Err();f.Close();if scanErr!=nil{return scanErr}}else if !errors.Is(err,os.ErrNotExist){return err}
 f,err:=os.OpenFile(path,os.O_CREATE|os.O_APPEND|os.O_WRONLY,0600);if err!=nil{return err};defer f.Close();enc:=json.NewEncoder(f)
 for _,e:=range events{if e.IdempotencyKey==""{return errors.New("event missing idempotency key")};if seen[e.IdempotencyKey]{continue};if err:=enc.Encode(e);err!=nil{return err};seen[e.IdempotencyKey]=true};return f.Sync()
}
func env(k string)string{return os.Getenv(k)}
func run(ctx context.Context)error{
 domain,login,password:=env("ENCOUNTER_DOMAIN"),env("ENCOUNTER_LOGIN"),env("ENCOUNTER_PASSWORD");gameRaw:=env("ENCOUNTER_GAME_ID")
 if domain==""||login==""||password==""||gameRaw==""{return errors.New("set ENCOUNTER_DOMAIN, ENCOUNTER_LOGIN, ENCOUNTER_PASSWORD and ENCOUNTER_GAME_ID")}
 gameID,err:=strconv.Atoi(gameRaw);if err!=nil||gameID<=0{return errors.New("ENCOUNTER_GAME_ID must be a positive integer")}
 interval:=30*time.Second;if v:=env("POLL_INTERVAL");v!=""{interval,err=time.ParseDuration(v);if err!=nil||interval<15*time.Second{return errors.New("POLL_INTERVAL must be at least 15s")}}
 statePath:=env("STATE_FILE");if statePath==""{statePath="./data/encounter-state.json"};outboxPath:=env("OUTBOX_FILE");if outboxPath==""{outboxPath="./data/encounter-outbox.jsonl"}
 client:=encx.New(domain,encx.WithTimeout(20*time.Second));authCtx,cancel:=context.WithTimeout(ctx,30*time.Second);defer cancel()
 loginResult,err:=client.Login(authCtx,login,password);if err!=nil{return fmt.Errorf("Encounter login failed: %w",err)};if loginResult==nil||loginResult.Error!=0{return errors.New("Encounter rejected login or requires additional verification; poller stopped")}
 previous,err:=readSnapshot(statePath);if err!=nil{return err}
 poll:=func()error{
  callCtx,cancel:=context.WithTimeout(ctx,20*time.Second);defer cancel();model,err:=client.GetGameModel(callCtx,gameID);if err!=nil{return fmt.Errorf("%w: %v",ErrTemporaryRead,err)}
  current,err:=BuildSnapshot(model);if errors.Is(err,ErrNoLevels){return err};if err!=nil{return err};if current.GameID!=gameID{return fmt.Errorf("requested game %d but Encounter returned %d",gameID,current.GameID)}
  if previous==nil{if err:=writeSnapshot(statePath,current);err!=nil{return err};previous=&current;fmt.Printf("baseline saved: game=%d team=%d levels=%d; no historical rewards emitted\n",current.GameID,current.TeamID,len(current.Levels));return nil}
  events,err:=Diff(*previous,current,time.Now());if err!=nil{return err};if err:=appendOutbox(outboxPath,events);err!=nil{return fmt.Errorf("persist outbox: %w",err)};if err:=writeSnapshot(statePath,current);err!=nil{return fmt.Errorf("persist snapshot: %w",err)};previous=&current
  for _,e:=range events{fmt.Printf("new passed level recorded locally: game=%d team=%d level=%d key=%s\n",e.GameID,e.TeamID,e.LevelID,e.IdempotencyKey)};return nil
 }
 for{err:=poll();if err!=nil{if errors.Is(err,ErrNoLevels){fmt.Println("Encounter has not exposed levels; waiting without creating a baseline")}else if errors.Is(err,ErrTemporaryRead){fmt.Printf("temporary read error; will retry: %v\n",err)}else{return err}}
  timer:=time.NewTimer(interval);select{case<-ctx.Done():timer.Stop();return nil;case<-timer.C:}
 }
}
func main(){if err:=run(context.Background());err!=nil{fmt.Fprintln(os.Stderr,err);os.Exit(1)}}
