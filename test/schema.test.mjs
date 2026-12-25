import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const schema = JSON.parse(
  readFileSync(new URL("../docs/report.schema.json", import.meta.url), "utf8"),
);
const source = ts.createSourceFile(
  "types.d.ts",
  readFileSync(new URL("../dist/types.d.ts", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest,
);

// Check the shipped declarations directly so a new or renamed public field
// cannot silently drift away from the JSON contract.
function checkObject(shape, declaration) {
  assert.equal(shape.type, "object");
  assert.equal(shape.additionalProperties, false);
  const members = declaration.members;
  assert.deepEqual(Object.keys(shape.properties).sort(), members.map((m) => m.name.text).sort());
  assert.deepEqual(
    [...shape.required].sort(),
    members
      .filter((m) => !m.questionToken)
      .map((m) => m.name.text)
      .sort(),
  );
  for (const { name, type } of members) {
    const field = shape.properties[name.text];
    if (ts.isTypeLiteralNode(type)) {
      checkObject(field, type);
    } else if (ts.isArrayTypeNode(type)) {
      assert.equal(field.type, "array");
      const item = type.elementType.getText(source);
      assert.equal(field.items.$ref, "#/$defs/" + item);
      assert.ok(schema.$defs[item]);
    } else if (ts.isUnionTypeNode(type)) {
      assert.equal(field.type, "string");
      assert.deepEqual([...field.enum].sort(), type.types.map((t) => t.literal.text).sort());
    } else if (ts.isLiteralTypeNode(type)) {
      assert.equal(field.const, Number(type.literal.text));
    } else {
      assert.equal(
        field.type === "integer" ? "number" : field.type,
        type.getText(source),
        name.text,
      );
    }
  }
}

test("the published JSON Schema and TypeScript declarations agree", () => {
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.properties.schemaVersion.const, 1);
  for (const [name, shape] of Object.entries({ Report: schema, ...schema.$defs })) {
    const declaration = source.statements.find(
      (node) => ts.isInterfaceDeclaration(node) && node.name.text === name,
    );
    assert.ok(declaration, name);
    checkObject(shape, declaration);
  }
});

test("v1 allows empty headings and zero counts, and uses one-based source positions", () => {
  const { Diagnostic, ExampleResult } = schema.$defs;
  assert.equal(ExampleResult.properties.heading.minLength ?? 0, 0);
  for (const count of Object.values(schema.properties.summary.properties)) {
    assert.equal(count.type, "integer");
    assert.equal(count.minimum, 0);
  }
  for (const position of [
    ExampleResult.properties.line,
    Diagnostic.properties.line,
    Diagnostic.properties.column,
  ]) {
    assert.equal(position.type, "integer");
    assert.equal(position.minimum, 1);
  }
});
