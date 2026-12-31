/** Loaded before each run of the tests (bunfig.toml): a test file that forgets it leaves nothing in /tmp either. */
import { afterAll } from "bun:test";
import { sweep } from "./scratch.ts";

afterAll(sweep);
