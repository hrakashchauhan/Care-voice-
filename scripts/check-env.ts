import "dotenv/config";
import {existsSync} from "node:fs";

console.log(".env file " + (existsSync(".env") ? "found" : "absent (process variables can also be used)"));
for (const name of ["GEMINI_API_KEY", "GROQ_API_KEY", "CEREBRAS_API_KEY"]) {
  const value=process.env[name]?.trim();
  const placeholder=Boolean(value && /^(your_|paste_|replace_)/i.test(value));
  console.log(name + " " + (value && !placeholder ? "configured" : placeholder ? "replace the placeholder" : "optional / empty"));
}
console.log("Provider keys are optional; local/browser audio and typed practice remain available.");

