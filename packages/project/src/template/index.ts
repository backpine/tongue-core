// @tongue-core/project/template: what a template is, where templates come from, and the files of a
// project made from one.

export {
  TemplateManifest, TEMPLATE_FILE, TYPES_LINK, PROJECT_TSCONFIG, PROJECT_GITIGNORE,
  parseTemplateManifest, projectFromTemplate, projectName,
  type Template, type TemplateFile, type TemplateSource,
} from "./template.ts";
