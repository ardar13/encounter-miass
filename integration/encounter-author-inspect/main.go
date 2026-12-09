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
type Report struct {
 GeneratedAt time.Time `json:"generatedAt"`
 Domain string `json:"domain"`
 GameID int `json:"gameId"`
 Engine string `json:"engine"`
 ScenarioTitle string `json:"scenarioTitle"`
 Levels []Level `json:"levels"`
 Scenario any `json:"scenario"`
}
func required(k string) string { v:=strings.TrimSpace(os.Getenv(k)); if v=="" { fmt.Fprintf(os.Stderr,"missing required environment variable %s\n",k); os.Exit(2) }; return v }
func main(){
 domain:=required("ENCOUNTER_DOMAIN")
 login:=required("ENCOUNTER_AUTHOR_LOGIN")
 password:=required("ENCOUNTER_AUTHOR_PASSWORD")
 gameID:=83309
 if v:=os.Getenv("ENCOUNTER_GAME_ID"); v!="" { if _,err:=fmt.Sscanf(v,"%d",&gameID); err!=nil||gameID<=0 { fmt.Fprintln(os.Stderr,"invalid ENCOUNTER_GAME_ID"); os.Exit(2) } }
 ctx,cancel:=context.WithTimeout(context.Background(),90*time.Second); defer cancel()
 client:=encx.New(domain,encx.WithTimeout(25*time.Second))
 loginResp,err:=client.Login(ctx,login,password)
 if err!=nil { fatal("author login",err,login,password) }
 if loginResp==nil||loginResp.Error!=0 { if loginResp==nil { fatal("author login",errors.New("empty login response"),login,password) }; fatal("author login",fmt.Errorf("Encounter login error %d: %s",loginResp.Error,encx.LoginErrorText(loginResp.Error)),login,password) }
 levels,err:=client.AdminGetLevels(ctx,gameID)
 if err!=nil { fatal("read admin level list",err,login,password) }
 doc,err:=client.GetGameScenario(ctx,gameID)
 if err!=nil { fatal("read author scenario export",err,login,password) }
 if doc==nil { fatal("read author scenario export",errors.New("empty scenario document"),login,password) }
 if doc.GameID!=0 && doc.GameID!=gameID { fatal("validate scenario identity",fmt.Errorf("scenario game id mismatch: %d",doc.GameID),login,password) }
 sort.Slice(levels,func(i,j int)bool{return levels[i].Number<levels[j].Number})
 report:=Report{GeneratedAt:time.Now().UTC(),Domain:domain,GameID:gameID,Engine:client.Engine().String(),ScenarioTitle:doc.GameTitle,Scenario:doc}
 for _,l:=range levels { report.Levels=append(report.Levels,Level{Number:l.Number,ID:l.ID,Name:l.Name}) }
 if len(report.Levels)==0 { fatal("validate author level list",errors.New("admin API returned no levels"),login,password) }
 if len(doc.Levels)>0 && len(doc.Levels)!=len(levels) { fatal("validate scenario completeness",fmt.Errorf("scenario export has %d levels but admin list has %d; refusing partial snapshot",len(doc.Levels),len(levels)),login,password) }
 out:=os.Getenv("AUTHOR_REPORT_PATH"); if out=="" { out="author-snapshot.json" }
 b,err:=json.MarshalIndent(report,"","  "); if err!=nil { fatal("encode report",err,login,password) }
 if err=os.WriteFile(out,b,0600); err!=nil { fatal("write report",err,login,password) }
 fmt.Printf("AUTHOR_READ_OK game=%d engine=%s admin_levels=%d scenario_levels=%d title=%q report=%s\n",gameID,report.Engine,len(levels),len(doc.Levels),doc.GameTitle,out)
}
func fatal(stage string,err error,secrets ...string){ s:=fmt.Sprintf("%T: %v",err,err); for _,v:=range secrets { if v!="" { s=strings.ReplaceAll(s,v,"[REDACTED]") } }; s=strings.ReplaceAll(strings.ReplaceAll(s,"\n"," "),"\r"," "); if len(s)>600{s=s[:600]}; fmt.Fprintf(os.Stderr,"AUTHOR_READ_FAILED stage=%s cause=%s\n",stage,s); os.Exit(1) }
