import { Schema, SchemaIssue } from "effect";
import { DocError } from "../errors.ts";

// Problems with a document, each at a path written the way people write one: `tracks[0].clips[2].id`.

export interface DocProblem {
  readonly path: string;
  readonly message: string;
}

/** `["tracks", 0, "id"]` as `tracks[0].id`. */
export function pathText(path: ReadonlyArray<unknown>): string {
  let out = "";
  for (const segment of path) {
    const key = typeof segment === "object" && segment !== null && "key" in segment ? segment.key : segment;
    if (typeof key === "number") out += `[${key}]`;
    else out += out === "" ? String(key) : `.${String(key)}`;
  }
  return out;
}

const formatter = SchemaIssue.makeFormatterStandardSchemaV1();

/** Every problem a Schema decode found. */
export const schemaProblems = (error: Schema.SchemaError): ReadonlyArray<DocProblem> =>
  formatter(error.issue).issues.map((i) => ({ path: pathText(i.path ?? []), message: i.message }));

/** One DocError for a list of problems: `subject: path: message; …`. */
export function docError(subject: string, problems: ReadonlyArray<DocProblem>): DocError {
  const listed = problems.map((p) => (p.path ? `${p.path}: ${p.message}` : p.message)).join("; ");
  return new DocError({ problems, message: `${subject}: ${listed}` });
}
