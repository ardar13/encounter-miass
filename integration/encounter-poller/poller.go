package main

import (
 "bufio"
 "context"
 "encoding/json"
 "errors"
 "fmt"
 "os"
 "path/filepath"
 "regexp"
 "sort"
 "strings"
 "strconv"
 "time"

 "github.com/skrashevich/encx-cli/encx"
)

var ErrNoLevels = errors.New("Encounter has not exposed levels yet")
var ErrTemporaryRead = errors.New("temporary Encounter read failure")
var aliasPattern = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,40}$`)

type LevelState struct { Passed bool `json:"passed"`; Number int `json:"number"` }
type Snapshot struct { GameID int `json:"gameId"`; TeamID int `json:"teamId"`; Levels map[int]LevelState `json:"levels"`; UpdatedAt time.Time `json:"updatedAt"` }
type Event struct { EventType string `json:"eventType"`; Source string `json:"source"`; GameID int `json:"gameId"`; TeamID int `json:"teamId"`; LevelID int `json:"levelId"`; LevelNumber int `json:"levelNumber"`; IdempotencyKey string `json:"idempotencyKey"`; ObservedAt time.Time `json:"observedAt"` }
type AccountConfig struct { Alias string `json:"alias"`; Login string `json:"login"`; Password string `json:"password"`; ExpectedTeamID int `json:"expectedTeamId,omitempty"` }
type AccountWorker struct { Config AccountConfig; Client *encx.Client; Previous *Snapshot; StatePath string; OutboxPath string }

func ParseAccounts(raw, singleLogin, singlePassword string) ([]AccountConfig,error) {
 var accounts []AccountConfig
 if raw!="" {
  if err:=json.Unmarshal([]byte(raw),&accounts);err!=nil{return nil,errors.New("ENCOUNTER_ACCOUNTS_JSON must be a JSON array of account objects")}
 } else if singleLogin!=""||singlePassword!="" {
  accounts=[]AccountConfig{{Alias:"default",Login:singleLogin,Password:singlePassword}}
 } else { return nil,errors.New("set ENCOUNTER_ACCOUNTS_JSON or ENCOUNTER_LOGIN and ENCOUNTER_PASSWORD") }
 if len(accounts)==0{return nil,errors.New("at least one Encounter account is required")}
 seen:=map[string]bool{}
 for _,a:=range accounts {
  if !aliasPattern.MatchString(a.Alias)||a.Login==""||a.Password==""||a.ExpectedTeamID<0{return nil,errors.New("each account needs a safe unique alias, login, password and optional positive expectedTeamId")}
  if seen[a.Alias]{return nil,fmt.Errorf("duplicate account alias %q",a.Alias)};seen[a.Alias]=true
 }
 return accounts,nil
}
func BuildSnapshot(m *encx.GameModel) (Snapshot,error) {
 if m==nil||m.GameId<=0||m.TeamId<=0{return Snapshot{},errors.New("invalid or empty Encounter GameModel")}
 if len(m.Levels)==0{return Snapshot{},ErrNoLevels}
 s:=Snapshot{GameID:m.GameId,TeamID:m.TeamId,Levels:map[int]LevelState{},UpdatedAt:time.Now().UTC()}
 for _,l:=range m.Levels {if l.LevelId<=0||l.LevelNumber<=0{return Snapshot{},fmt.Errorf("invalid level identity: id=%d number=%d",l.LevelId,l.LevelNumber)};if _,ok:=s.Levels[l.LevelId];ok{return Snapshot{},fmt.Errorf("duplicate level id %d",l.LevelId)};s.Levels[l.LevelId]=LevelState{Passed:l.IsPassed,Number:l.LevelNumber}}
 return s,nil
}
func Diff(before,after Snapshot,now time.Time)([]Event,error) {
 if before.GameID!=after.GameID||before.TeamID!=after.TeamID{return nil,errors.New("Encounter game/team identity changed")}
 if len(before.Levels)!=len(after.Levels){return nil,errors.New("level set changed; re-baseline required")}
 ids:=make([]int,0,len(after.Levels));for id:=range after.Levels{ids=append(ids,id)};sort.Ints(ids);events:=[]Event{}
 for _,id:=range ids {old,ok:=before.Levels[id];if !ok{return nil,fmt.Errorf("new level %d; re-baseline required",id)};cur:=after.Levels[id];if old.Number!=cur.Number{return nil,fmt.Errorf("level %d number changed; re-baseline required",id)};if !old.Passed&&cur.Passed{events=append(events,Event{EventType:"EncounterLevelPassed",Source:"encounter-readonly-poller",GameID:after.GameID,TeamID:after.TeamID,LevelID:id,LevelNumber:cur.Number,IdempotencyKey:fmt.Sprintf("encounter:%d:%d:%d:passed",after.GameID,after.TeamID,id),ObservedAt:now.UTC()})}}
 return events,nil
}
func readSnapshot(path string)(*Snapshot,error){b,err:=os.ReadFile(path);if errors.Is(err,os.ErrNotExist){return nil,nil};if err!=nil{return nil,err};var s Snapshot;if err=json.Unmarshal(b,&s);err!=nil{return nil,fmt.Errorf("decode state: %w",err)};if s.GameID<=0||s.TeamID<=0||len(s.Levels)==0{return nil,errors.New("stored state is incomplete; manual recovery required")};return &s,nil}
func writeSnapshot(path string,s Snapshot)error{if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err};b,err:=json.MarshalIndent(s,"","  ");if err!=nil{return err};tmp:=path+".tmp";if err=os.WriteFile(tmp,b,0600);err!=nil{return err};return os.Rename(tmp,path)}
func appendOutbox(path string,events []Event)error {
 if len(events)==0{return nil};if err:=os.MkdirAll(filepath.Dir(path),0700);err!=nil{return err};seen:=map[string]bool{}
 if f,err:=os.Open(path);err==nil{sc:=bufio.NewScanner(f);for sc.Scan(){var old Event;if e:=json.Unmarshal(sc.Bytes(),&old);e!=nil{f.Close();return fmt.Errorf("decode existing outbox: %w",e)};if old.IdempotencyKey!=""{seen[old.IdempotencyKey]=true}};scanErr:=sc.Err();f.Close();if scanErr!=nil{return scanErr}}else if !errors.Is(err,os.ErrNotExist){return err}
 f,err:=os.OpenFile(path,os.O_CREATE|os.O_APPEND|os.O_WRONLY,0600);if err!=nil{return err};defer f.Close();enc:=json.NewEncoder(f)
 for _,e:=range events{if e.IdempotencyKey==""{return errors.New("event missing idempotency key")};if seen[e.IdempotencyKey]{continue};if err:=enc.Encode(e);err!=nil{return err};seen[e.IdempotencyKey]=true};return f.Sync()
}
func env(k string)string{return os.Getenv(k)}

// safeReadError keeps the library's useful HTTP/error classification while
// removing account credentials before anything reaches the Actions log.
func safeReadError(err error, account AccountConfig) string {
 if err == nil { return "unknown error" }
 detail := fmt.Sprintf("%T: %v", err, err)
 for _, secret := range []string{account.Password, account.Login} {
  if secret != "" { detail = strings.ReplaceAll(detail, secret, "[REDACTED]") }
 }
 detail = strings.ReplaceAll(detail, "\\r", " ")
 detail = strings.ReplaceAll(detail, "\\n", " ")
 if len(detail) > 700 { detail = detail[:700] + "...[truncated]" }
 return detail
}

func NewWorkers(domain string,gameID int,accounts []AccountConfig,stateDir,outboxDir string)([]*AccountWorker,error) {
 workers:=make([]*AccountWorker,0,len(accounts))
 for _,a:=range accounts {
  client:=encx.New(domain,encx.WithTimeout(20*time.Second))
  authCtx,cancel:=context.WithTimeout(context.Background(),30*time.Second)
  result,err:=client.Login(authCtx,a.Login,a.Password);cancel()
  if err!=nil||result==nil||result.Error!=0{return nil,fmt.Errorf("Encounter authentication failed for account alias %q",a.Alias)}
  state,err:=readSnapshot(filepath.Join(stateDir,a.Alias+".json"));if err!=nil{return nil,fmt.Errorf("state for account %q: %w",a.Alias,err)}
  if state!=nil&&(state.GameID!=gameID||(a.ExpectedTeamID>0&&state.TeamID!=a.ExpectedTeamID)){return nil,fmt.Errorf("stored state identity mismatch for account %q",a.Alias)}
  workers=append(workers,&AccountWorker{Config:a,Client:client,Previous:state,StatePath:filepath.Join(stateDir,a.Alias+".json"),OutboxPath:filepath.Join(outboxDir,a.Alias+".jsonl")})
 }
 return workers,nil
}
func (w *AccountWorker) Poll(ctx context.Context,gameID int)error {
 callCtx,cancel:=context.WithTimeout(ctx,20*time.Second);defer cancel()
 model,err:=w.Client.GetGameModel(callCtx,gameID);if err!=nil{return fmt.Errorf("%w: account=%s; cause=%s",ErrTemporaryRead,w.Config.Alias,safeReadError(err,w.Config))}
 current,err:=BuildSnapshot(model);if errors.Is(err,ErrNoLevels){return err};if err!=nil{return err}
 if current.GameID!=gameID{return fmt.Errorf("account %s: requested game %d but Encounter returned %d",w.Config.Alias,gameID,current.GameID)}
 if w.Config.ExpectedTeamID>0&&current.TeamID!=w.Config.ExpectedTeamID{return fmt.Errorf("account %s: expected team %d but Encounter returned %d",w.Config.Alias,w.Config.ExpectedTeamID,current.TeamID)}
 if w.Previous==nil{if err:=writeSnapshot(w.StatePath,current);err!=nil{return err};w.Previous=&current;fmt.Printf("baseline saved: account=%s game=%d team=%d levels=%d; no historical events\n",w.Config.Alias,current.GameID,current.TeamID,len(current.Levels));return nil}
 events,err:=Diff(*w.Previous,current,time.Now());if err!=nil{return fmt.Errorf("account %s: %w",w.Config.Alias,err)}
 if err:=appendOutbox(w.OutboxPath,events);err!=nil{return fmt.Errorf("account %s persist outbox: %w",w.Config.Alias,err)}
 if err:=writeSnapshot(w.StatePath,current);err!=nil{return fmt.Errorf("account %s persist snapshot: %w",w.Config.Alias,err)}
 w.Previous=&current
 for _,e:=range events{fmt.Printf("new passed level recorded locally: account=%s game=%d team=%d level=%d key=%s\n",w.Config.Alias,e.GameID,e.TeamID,e.LevelID,e.IdempotencyKey)}
 return nil
}
func run(ctx context.Context)error {
 domain:=env("ENCOUNTER_DOMAIN");gameRaw:=env("ENCOUNTER_GAME_ID")
 if domain==""||gameRaw==""{return errors.New("set ENCOUNTER_DOMAIN and ENCOUNTER_GAME_ID")}
 gameID,err:=strconv.Atoi(gameRaw);if err!=nil||gameID<=0{return errors.New("ENCOUNTER_GAME_ID must be a positive integer")}
 accounts,err:=ParseAccounts(env("ENCOUNTER_ACCOUNTS_JSON"),env("ENCOUNTER_LOGIN"),env("ENCOUNTER_PASSWORD"));if err!=nil{return err}
 interval:=30*time.Second;if v:=env("POLL_INTERVAL");v!=""{interval,err=time.ParseDuration(v);if err!=nil||interval<15*time.Second{return errors.New("POLL_INTERVAL must be at least 15s")}}
 stateDir:=env("STATE_DIR");if stateDir==""{stateDir="./data/state"};outboxDir:=env("OUTBOX_DIR");if outboxDir==""{outboxDir="./data/outbox"}
 workers,err:=NewWorkers(domain,gameID,accounts,stateDir,outboxDir);if err!=nil{return err}
 fmt.Printf("read-only poller initialized: game=%d accounts=%d interval=%s\n",gameID,len(workers),interval)
 once:=env("POLL_ONCE")=="true"
 for {
  for _,w:=range workers {
   err:=w.Poll(ctx,gameID)
   if err!=nil {if errors.Is(err,ErrNoLevels){fmt.Printf("account=%s: levels not exposed yet; waiting\n",w.Config.Alias)}else if errors.Is(err,ErrTemporaryRead){fmt.Printf("temporary read error; retry scheduled for account=%s\n",w.Config.Alias)}else{return err}}
  }
  if once{return nil}
  timer:=time.NewTimer(interval);select{case<-ctx.Done():timer.Stop();return nil;case<-timer.C:}
 }
}
func main(){if err:=run(context.Background());err!=nil{fmt.Fprintln(os.Stderr,err);os.Exit(1)}}
