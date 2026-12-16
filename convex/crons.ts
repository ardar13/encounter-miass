import {cronJobs} from "convex/server";
import {internal} from "./_generated/api";
const crons=cronJobs();
crons.interval("Remove expired player positions",{minutes:1},internal.players.expireGps,{});
crons.interval("Remove expired finish check-ins",{minutes:1},internal.finish.purge,{});
export default crons;
