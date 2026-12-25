export interface PreparedPackage {
  name: string;
  version: string;
  directory: string;
}

export interface Snippet {
  line: number;
  code: string;
  language: "ts" | "tsx";
  heading: string;
}

export interface Diagnostic {
  line: number;
  column: number;
  code: number;
  message: string;
  inSetup?: boolean;
}

export interface ExampleResult {
  line: number;
  heading: string;
  status: "passed" | "broken" | "skipped";
  baseline: Diagnostic[];
  candidate: Diagnostic[];
}

export interface Report {
  schemaVersion: 1;
  packageName: string;
  baseline: string;
  candidate: string;
  docs: string;
  summary: { total: number; passed: number; broken: number; skipped: number };
  examples: ExampleResult[];
}
