import {load} from "./runtime.mjs";
import {checkDomain} from "./checks.mjs";
await checkDomain("event-registration",await load("server/index.mjs"));
console.log("event-registration: shared behaviour passed");
