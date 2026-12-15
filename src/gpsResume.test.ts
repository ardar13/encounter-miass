import {describe,it,expect} from "vitest";
import {matchesLaunch,parseLease} from "./gpsResume";
const scope="a".repeat(64),run="b".repeat(32),device="d".repeat(64);
describe("GPS after reload",()=>{
  it("resumes only a live lease for the same player and device",()=>{
    const lease={scope,run,until:12000};
    expect(parseLease(lease,scope,11999)).toEqual(lease);
    expect(parseLease(lease,scope,12000)).toBeNull();
    expect(parseLease(lease,device,1000)).toBeNull();
    expect(parseLease({...lease,run:"bad"},scope,1000)).toBeNull();
    expect(parseLease(null,scope,1000)).toBeNull();
  });
  it("cannot reuse a session for a different launch or device",()=>{
    const binding={ticketHash:scope,tokenHash:device};
    expect(matchesLaunch(binding,scope,device)).toBe(true);
    expect(matchesLaunch(binding,device,device)).toBe(false);
    expect(matchesLaunch(binding,scope,scope)).toBe(false);
    expect(matchesLaunch(binding,"",device)).toBe(false);
  });
});
