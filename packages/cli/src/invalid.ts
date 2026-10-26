import { InvalidRequest } from "@tongue-core/sdk";

/** An argument the command line parsed but the film can't honor (a point that isn't in it, say), as
 *  the SDK's InvalidRequest: exit 2, like any other wrong input. (Exit 64 is for command lines that
 *  don't parse.) */
export const invalidArgument = (e: unknown): InvalidRequest => new InvalidRequest({ message: e instanceof Error ? e.message : String(e) });
