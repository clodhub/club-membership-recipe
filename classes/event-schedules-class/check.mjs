import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("event-schedules",await load("server/index.mjs"));
console.log("event-schedules: shared behaviour passed");
