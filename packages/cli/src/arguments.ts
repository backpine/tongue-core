import { Argument } from "effect/cli";

export const filmArgument = Argument.String("film").pipe(Argument.withDescription("The film module, e.g. src/film.tsx (its default export is <Film>)"));
