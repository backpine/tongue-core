import { expect, test } from "bun:test";
import { deniedAccess } from "../src/gpu/access.ts";

const device = "/dev/dri/renderD128";
const groups = "render:x:992:sue\ntongue-render:x:993:jo,sam\nvideo:x:44:anne";

test("a fresh login activates both distribution and Tongue Renderer group grants", () => {
  for (const user of ["sue", "jo", "sam"]) {
    const report = deniedAccess(device, 992, [44], user, groups);
    expect(report.status).toBe("refresh-session");
    expect(report.message).not.toContain("sudo");
  }
  expect(deniedAccess(device, 992, [992], "sue", "").status).toBe("blocked");
  expect(deniedAccess(device, 992, [993], "sam", groups).status).toBe("blocked");
});

test("missing access recommends the scoped helper without encouraging a root render", () => {
  const report = deniedAccess(device, 992, [44], "ann", groups);
  expect(report.status).toBe("permission-denied");
  expect(report.message).toContain("Tongue Renderer");
  expect(report.message).toContain("tongue-render-access' grant");
});
