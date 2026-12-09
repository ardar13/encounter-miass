package main

import (
  "testing"
  "time"
  "github.com/skrashevich/encx-cli/encx"
)

func TestBuildSnapshotAndDiffPassedTransition(t *testing.T) {
  beforeModel:=&encx.GameModel{GameId:343,TeamId:77,Levels:[]encx.LevelSummary{{LevelId:1001,LevelNumber:1,IsPassed:false},{LevelId:1002,LevelNumber:2,IsPassed:true}}}
  afterModel:=&encx.GameModel{GameId:343,TeamId:77,Levels:[]encx.LevelSummary{{LevelId:1001,LevelNumber:1,IsPassed:true},{LevelId:1002,LevelNumber:2,IsPassed:true}}}
  before,err:=BuildSnapshot(beforeModel);if err!=nil{t.Fatal(err)};after,err:=BuildSnapshot(afterModel);if err!=nil{t.Fatal(err)}
  events,err:=Diff(before,after,time.Unix(100,0));if err!=nil{t.Fatal(err)}
  if len(events)!=1||events[0].LevelID!=1001||events[0].IdempotencyKey!="encounter:343:77:1001:passed"{t.Fatalf("unexpected events: %#v",events)}
}

func TestNoEventForDismissedOrAlreadyPassed(t *testing.T) {
  a:=Snapshot{GameID:1,TeamID:2,Levels:map[int]bool{10:true,11:false}}
  b:=Snapshot{GameID:1,TeamID:2,Levels:map[int]bool{10:true,11:false}}
  events,err:=Diff(a,b,time.Now());if err!=nil{t.Fatal(err)};if len(events)!=0{t.Fatalf("expected no events, got %d",len(events))}
}

func TestFailsClosedOnChangedLevelSetOrTeam(t *testing.T) {
  a:=Snapshot{GameID:1,TeamID:2,Levels:map[int]bool{10:false}}
  b:=Snapshot{GameID:1,TeamID:2,Levels:map[int]bool{10:true,11:false}}
  if _,err:=Diff(a,b,time.Now());err==nil{t.Fatal("expected changed level set error")}
  b=Snapshot{GameID:1,TeamID:3,Levels:map[int]bool{10:true}}
  if _,err:=Diff(a,b,time.Now());err==nil{t.Fatal("expected team identity error")}
}

func TestBuildSnapshotRejectsEmptyAndDuplicateLevels(t *testing.T) {
  if _,err:=BuildSnapshot(&encx.GameModel{GameId:1,TeamId:2});err==nil{t.Fatal("expected empty levels error")}
  m:=&encx.GameModel{GameId:1,TeamId:2,Levels:[]encx.LevelSummary{{LevelId:10,LevelNumber:1},{LevelId:10,LevelNumber:2}}}
  if _,err:=BuildSnapshot(m);err==nil{t.Fatal("expected duplicate id error")}
}