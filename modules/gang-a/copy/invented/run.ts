/** The command itself over the invented class: its book and its day, for a test that runs it as a process of its own. */
import { asProcess } from "../run.ts";
import { books, TODAY } from "./sources.ts";

asProcess(process.argv.slice(2), { books: books(), today: TODAY });
