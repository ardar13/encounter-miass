package main

import (
 "context"
 "encoding/json"
 "errors"
 "fmt"
 "os"
 "sort"
 "strings"
 "time"

 "github.com/skrashevich/encx-cli/encx"
)

type Level struct { Number int `json:"number"`; ID int `json:"id"`; Name string `json:"name"` }
type TaskEntry struct { ID int `json:"id"`; Data *encx.AdminTask `json:"data,omitempty"`; Error string `json:"error,omitempty"` }
type HintEntry struct { ID int `json:"id"`; Data *encx.AdminHint `json:"data,omitempty"`; Error string `json:"error,omitempty"` }
type BonusEntry struct { ID int `json:"id"`; Data *encx.AdminBonus `json:"data,omitempty"`; Error string `json:"error,omitempty"` }
type MessageEntry struct { ID int `json:"id"`; Data *encx.AdminGameMessage `json:"data,omitempty"`; Error string `json:"error,omitempty"` }
type EncounterTeam struct { TeamID int `json:"teamId"`; Name string `json:"name"`; Status int `json:"status"`; Participants int `json:"participants"` }

type LevelAudit struct {
 Number int `json:"number"`
 ID int `json:"id"`
 Name string `json:"name"`
 Comment string `json:"comment,omitempty"`
 Settings *encx.AdminLevelSettings `json:"settings,omitempty"`
 Tasks []TaskEntry `json:"tasks"`
 Hints []HintEntry `json:"hints"`
 Bonuses []BonusEntry `json:"bonuses"`
 Sectors []encx.AdminSector `json:"sectors"`
 Messages []MessageEntry `json:"messages"`
 Teams []encx.AdminTeam `json:"teams"`
 Errors []string `json:"errors,omitempty"`
}
type Report struct {
 GeneratedAt time.Time `json:"generatedAt"`
 Domain string `json:"domain"`
 GameID int `json:"gameId"`
 Engine string `json:"engine"`
 ScenarioTitle string `json:"scenarioTitle"`
 Levels []Level `json:"levels"`
 ExpectedLevels int `json:"expectedLevels"`
 CompletedLevels int `json:"completedLevels"`
 Complete bool `json:"complete"`
 Scenario any `json:"scenario"`
 LevelAudits []LevelAudit `json:"levelAudits"`
 EncounterTeams []EncounterTeam `json:"encounterTeams"`
 ActionMonitor []encx.AdminActionMonitorEntry `json:"actionMonitor"`
 ActionMonitorError string `json:"actionMonitorError,omitempty"`
 RosterError string `json:"rosterError,omitempty"`
 AssetEnumeration string `json:"assetEnumeration"`
 InspectionSummary string `json:"inspectionSummary"`
}

func required(k string) string {
 v:=strings.TrimSpace(os.Getenv(k))
 if v=="" { fmt.Fprintf(os.Stderr,"missing required environment variable %s\n",k); os.Exit(2) }
 return v
}

func readLevelAudit(ctx context.Context, c *encx.Client, gameID int, l Level) LevelAudit {
 a:=LevelAudit{Number:l.Number,ID:l.ID,Name:l.Name,Tasks:[]TaskEntry{},Hints:[]HintEntry{},Bonuses:[]BonusEntry{},Sectors:[]encx.AdminSector{},Messages:[]MessageEntry{},Teams:[]encx.AdminTeam{}}
 if n,comment,err:=c.AdminGetComment(ctx,gameID,l.Number); err!=nil { a.Errors=append(a.Errors,"comment: "+err.Error()) } else { if n!="" { a.Name=n }; a.Comment=comment }
 if v,err:=c.AdminGetLevelSettings(ctx,gameID,l.Number); err!=nil { a.Errors=append(a.Errors,"settings: "+err.Error()) } else { a.Settings=v }
 if v,err:=c.AdminGetTeams(ctx,gameID,l.Number); err!=nil { a.Errors=append(a.Errors,"teams: "+err.Error()) } else { a.Teams=v }

 ids,err:=c.AdminGetTaskIds(ctx,gameID,l.Number)
 if err!=nil { a.Errors=append(a.Errors,"task IDs: "+err.Error()) } else { sort.Ints(ids); for _,id:=range ids { e:=TaskEntry{ID:id}; e.Data,err=c.AdminGetTask(ctx,gameID,l.Number,id); if err!=nil { e.Error=err.Error() }; a.Tasks=append(a.Tasks,e) } }
 ids,err=c.AdminGetHintIds(ctx,gameID,l.Number)
 if err!=nil { a.Errors=append(a.Errors,"hint IDs: "+err.Error()) } else { sort.Ints(ids); for _,id:=range ids { e:=HintEntry{ID:id}; e.Data,err=c.AdminGetHint(ctx,gameID,l.Number,id); if err!=nil { e.Error=err.Error() }; a.Hints=append(a.Hints,e) } }
 ids,err=c.AdminGetBonusIds(ctx,gameID,l.Number)
 if err!=nil { a.Errors=append(a.Errors,"bonus IDs: "+err.Error()) } else { sort.Ints(ids); for _,id:=range ids { e:=BonusEntry{ID:id}; e.Data,err=c.AdminGetBonus(ctx,gameID,l.Number,id); if err!=nil { e.Error=err.Error() }; a.Bonuses=append(a.Bonuses,e) } }
 if v,err:=c.AdminGetSectorAnswers(ctx,gameID,l.Number); err!=nil { a.Errors=append(a.Errors,"sectors/answers: "+err.Error()) } else { a.Sectors=v }
 ids,err=c.AdminGetMessageIds(ctx,gameID,l.Number)
 if err!=nil { a.Errors=append(a.Errors,"message IDs: "+err.Error()) } else { sort.Ints(ids); for _,id:=range ids { e:=MessageEntry{ID:id}; e.Data,err=c.AdminGetMessage(ctx,gameID,l.Number,id); if err!=nil { e.Error=err.Error() }; a.Messages=append(a.Messages,e) } }
 return a
}

func main() {
 domain:=required("ENCOUNTER_DOMAIN"); login:=required("ENCOUNTER_AUTHOR_LOGIN"); password:=required("ENCOUNTER_AUTHOR_PASSWORD")
 gameID:=83309
 if v:=os.Getenv("ENCOUNTER_GAME_ID"); v!="" { if _,err:=fmt.Sscanf(v,"%d",&gameID); err!=nil||gameID<=0 { fmt.Fprintln(os.Stderr,"invalid ENCOUNTER_GAME_ID"); os.Exit(2) } }
 // Author-side reads are sequential and can be slow on legacy Encounter endpoints.
 // Keep a generous overall budget; if it expires, preserve the partial report.
 ctx,cancel:=context.WithTimeout(context.Background(),20*time.Minute); defer cancel()
 client:=encx.New(domain,encx.WithTimeout(25*time.Second))
 loginResp,err:=client.Login(ctx,login,password)
 if err!=nil { fatal("author login",err,login,password) }
 if loginResp==nil||loginResp.Error!=0 { if loginResp==nil { fatal("author login",errors.New("empty login response"),login,password) }; fatal("author login",fmt.Errorf("Encounter login error %d: %s",loginResp.Error,encx.LoginErrorText(loginResp.Error)),login,password) }
 games,err:=client.AdminGetGames(ctx)
 if err!=nil { fatal("enumerate organiser games",err,login,password) }
 targetFound:=false
 for _,g:=range games { if g.ID==gameID { targetFound=true; fmt.Printf("TARGET_GAME_FOUND id=%d title=%q number=%d\\n",g.ID,g.Title,g.Number); break } }
 if !targetFound {
  visible:=make([]string,0,len(games))
  for _,g:=range games { visible=append(visible,fmt.Sprintf("%d:%s",g.ID,g.Title)) }
  fatal("validate test game access",fmt.Errorf("game %d is not in the organiser game list; visible games=%v",gameID,visible),login,password)
 }
 levels,err:=client.AdminGetLevels(ctx,gameID); if err!=nil { fatal("read admin level list",err,login,password) }
 doc,err:=client.GetGameScenario(ctx,gameID); if err!=nil { fatal("read author scenario export",err,login,password) }
 if doc==nil { fatal("read author scenario export",errors.New("empty scenario document"),login,password) }
 if doc.GameID!=0&&doc.GameID!=gameID { fatal("validate scenario identity",fmt.Errorf("scenario game id mismatch: %d",doc.GameID),login,password) }
 sort.Slice(levels,func(i,j int)bool{return levels[i].Number<levels[j].Number})

 report:=Report{GeneratedAt:time.Now().UTC(),Domain:domain,GameID:gameID,Engine:string(client.Engine()),ScenarioTitle:doc.GameTitle,Scenario:doc,EncounterTeams:[]EncounterTeam{},AssetEnumeration:"not_supported_by_current_read_methods",ExpectedLevels:len(levels)}
 // Read the organizer action monitor. Number is retained as the source row identifier;
 // later polling must verify whether it is stable and monotonic before ingestion.
 if entries, monitorErr := client.AdminGetActionMonitor(ctx, gameID); monitorErr != nil {
  report.ActionMonitorError = monitorErr.Error()
 } else { report.ActionMonitor = entries }
 // Read the organizer roster once. It contains Encounter team IDs used for
 // an explicit one-to-one mapping in the companion application.
 participants, rosterErr := client.AdminGetPlayers(ctx, gameID)
 if rosterErr != nil {
  report.RosterError = rosterErr.Error()
 } else {
  byTeam := map[int]*EncounterTeam{}
  for _, p := range participants {
   if p.TeamID <= 0 { continue }
   row := byTeam[p.TeamID]
   if row == nil { row = &EncounterTeam{TeamID:p.TeamID,Name:p.Name,Status:p.Status}; byTeam[p.TeamID]=row }
   row.Participants++
  }
  teamIDs := make([]int,0,len(byTeam))
  for id := range byTeam { teamIDs=append(teamIDs,id) }
  sort.Ints(teamIDs)
  for _,id := range teamIDs { report.EncounterTeams=append(report.EncounterTeams,*byTeam[id]) }
 }


 for _,l:=range levels { report.Levels=append(report.Levels,Level{Number:l.Number,ID:l.ID,Name:l.Name}) }
 if len(report.Levels)==0 { fatal("validate author level list",errors.New("admin API returned no levels"),login,password) }
 if len(doc.Levels)>0&&len(doc.Levels)!=len(levels) { fatal("validate scenario completeness",fmt.Errorf("scenario export has %d levels but admin list has %d; refusing mismatched snapshot",len(doc.Levels),len(levels)),login,password) }
 for _,l:=range report.Levels {
  if ctx.Err()!=nil { break }
  report.LevelAudits=append(report.LevelAudits,readLevelAudit(ctx,client,gameID,l))
  report.CompletedLevels=len(report.LevelAudits)
 }
 report.Complete=report.CompletedLevels==report.ExpectedLevels
 tasks,hints,bonuses,sectors,messages,errs:=0,0,0,0,0,0
 for _,a:=range report.LevelAudits {
  tasks+=len(a.Tasks); hints+=len(a.Hints); bonuses+=len(a.Bonuses); sectors+=len(a.Sectors); messages+=len(a.Messages); errs+=len(a.Errors)
  for _,v:=range a.Tasks { if v.Error!="" { errs++ } }; for _,v:=range a.Hints { if v.Error!="" { errs++ } }; for _,v:=range a.Bonuses { if v.Error!="" { errs++ } }; for _,v:=range a.Messages { if v.Error!="" { errs++ } }
 }
 report.InspectionSummary=fmt.Sprintf("complete=%t levels=%d/%d tasks=%d hints=%d bonuses=%d sectors=%d messages=%d read_errors=%d; assets not enumerated",report.Complete,report.CompletedLevels,report.ExpectedLevels,tasks,hints,bonuses,sectors,messages,errs)
 out:=os.Getenv("AUTHOR_REPORT_PATH"); if out=="" { out="author-snapshot.json" }
 b,err:=json.MarshalIndent(report,"","  "); if err!=nil { fatal("encode report",err,login,password) }
 if err=os.WriteFile(out,b,0600); err!=nil { fatal("write report",err,login,password) }
 fmt.Printf("AUTHOR_READ_OK game=%d engine=%s admin_levels=%d scenario_levels=%d detailed_levels=%d complete=%t summary=%q report=%s\n",gameID,report.Engine,len(levels),len(doc.Levels),len(report.LevelAudits),report.Complete,report.InspectionSummary,out)
}
func fatal(stage string,err error,secrets ...string) {
 s:=fmt.Sprintf("%T: %v",err,err); for _,v:=range secrets { if v!="" { s=strings.ReplaceAll(s,v,"[REDACTED]") } }; s=strings.ReplaceAll(strings.ReplaceAll(s,"\n"," "), "\r"," "); if len(s)>600 { s=s[:600] }; fmt.Fprintf(os.Stderr,"AUTHOR_READ_FAILED stage=%s cause=%s\n",stage,s); os.Exit(1)
}
