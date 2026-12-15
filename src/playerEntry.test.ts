import {describe,it,expect} from "vitest";
import {deviceCallsign,nameTaken,rehearsalEntry} from "./playerEntry";
describe("test player entry",()=>{
 it("takes players to game 83319, never production 83309",()=>expect(new URL(rehearsalEntry).pathname).toBe("/gameengines/encounter/play/83319"));
 it("suggests a different device callsign without exceeding the server limit",()=>{
  expect(deviceCallsign("Ardar2 телефон","A1B2")).toBe("Ardar2 телефон · A1B2");
  expect(deviceCallsign("А".repeat(32),"C6D9")).toHaveLength(32);
  expect(nameTaken("Error: Игрок с таким именем уже зарегистрирован в этой команде")).toBe(true);
  expect(nameTaken("ошибка соединения")).toBe(false);
 });
});
