/**
 * Prüft JSON streng gegen die Typen aus `@jellyfin/sdk`. Die Apps lesen
 * genauso streng: ein unbekannter Aufzählungswert oder ein fehlendes Feld, das
 * nicht leer sein darf, und die ganze Antwort ist für sie unbrauchbar.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const MODELS = path.join(
  path.dirname(require.resolve('@jellyfin/sdk/package.json')),
  'lib/generated-client/models',
);
/** ISO 8601 mit Zeitzone `Z`, sonst lesen die Swift-Apps das Datum nicht. */
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const DATE_FIELD = /(Date|CheckIn)$|^Date[A-Z]|^(Start|End)Date/;

const interfaces = new Map<string, ts.InterfaceDeclaration>();
const enums = new Map<string, Set<string>>();

for (const name of fs.readdirSync(MODELS)) {
  if (!name.endsWith('.d.ts')) continue;
  const source = ts.createSourceFile(
    name,
    fs.readFileSync(path.join(MODELS, name), 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of source.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      interfaces.set(statement.name.text, statement);
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const { type } = declaration;
      if (!type || !ts.isTypeLiteralNode(type)) continue;
      const values = type.members.flatMap((member) =>
        ts.isPropertySignature(member) &&
        member.type &&
        ts.isLiteralTypeNode(member.type) &&
        ts.isStringLiteral(member.type.literal)
          ? [member.type.literal.text]
          : [],
      );
      enums.set(declaration.name.getText(source), new Set(values));
    }
  }
}

const isNull = (node: ts.TypeNode) =>
  ts.isLiteralTypeNode(node) && node.literal.kind === ts.SyntaxKind.NullKeyword;

const isPrimitive = (node: ts.TypeNode) =>
  node.kind === ts.SyntaxKind.BooleanKeyword ||
  node.kind === ts.SyntaxKind.NumberKeyword ||
  node.kind === ts.SyntaxKind.StringKeyword;

function checkType(
  node: ts.TypeNode,
  value: unknown,
  at: string,
  errors: string[],
): void {
  const fail = (expected: string) =>
    errors.push(
      `${at}: ${expected} erwartet, ${JSON.stringify(value)} erhalten`,
    );

  if (ts.isUnionTypeNode(node)) {
    if (value === null && node.types.some(isNull)) return;
    const [first] = node.types.filter((type) => !isNull(type));
    if (first) checkType(first, value, at, errors);
    return;
  }
  if (value === null || value === undefined) {
    fail('kein null');
    return;
  }
  switch (node.kind) {
    case ts.SyntaxKind.StringKeyword:
      if (typeof value !== 'string') fail('Text');
      return;
    case ts.SyntaxKind.NumberKeyword:
      if (typeof value !== 'number') fail('Zahl');
      return;
    case ts.SyntaxKind.BooleanKeyword:
      if (typeof value !== 'boolean') fail('Wahrheitswert');
      return;
    case ts.SyntaxKind.AnyKeyword:
    case ts.SyntaxKind.UnknownKeyword:
    case ts.SyntaxKind.ObjectKeyword:
      return;
  }
  if (ts.isArrayTypeNode(node)) {
    checkArray(node.elementType, value, at, errors);
    return;
  }
  if (ts.isTypeLiteralNode(node)) {
    const index = node.members.find(ts.isIndexSignatureDeclaration);
    if (!index || typeof value !== 'object') {
      fail('Verzeichnis');
      return;
    }
    for (const [key, entry] of Object.entries(value)) {
      checkType(index.type, entry, `${at}.${key}`, errors);
    }
    return;
  }
  if (ts.isTypeReferenceNode(node)) {
    const name = node.typeName.getText();
    if (name === 'Array') {
      const [element] = node.typeArguments ?? [];
      if (element) checkArray(element, value, at, errors);
      return;
    }
    const allowed = enums.get(name);
    if (allowed) {
      if (typeof value !== 'string' || !allowed.has(value)) fail(name);
      return;
    }
    checkInterface(name, value, at, errors);
    return;
  }
  errors.push(`${at}: Typ ${node.getText()} wird nicht geprüft`);
}

function checkArray(
  element: ts.TypeNode,
  value: unknown,
  at: string,
  errors: string[],
): void {
  if (!Array.isArray(value)) {
    errors.push(`${at}: Liste erwartet, ${JSON.stringify(value)} erhalten`);
    return;
  }
  value.forEach((entry, index) =>
    checkType(element, entry, `${at}[${index}]`, errors),
  );
}

function checkInterface(
  name: string,
  value: unknown,
  at: string,
  errors: string[],
): void {
  const declaration = interfaces.get(name);
  if (!declaration) {
    errors.push(`${at}: unbekannter Typ ${name}`);
    return;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${at}: ${name} erwartet, ${JSON.stringify(value)} erhalten`);
    return;
  }
  const known = new Set<string>();
  for (const member of declaration.members) {
    if (!ts.isPropertySignature(member) || !member.type) continue;
    const field = member.name.getText().replaceAll("'", '');
    known.add(field);
    const entry = (value as Record<string, unknown>)[field];
    if (entry === undefined) {
      if (isPrimitive(member.type)) errors.push(`${at}.${field}: fehlt`);
      continue;
    }
    if (
      DATE_FIELD.test(field) &&
      typeof entry === 'string' &&
      !DATE.test(entry)
    ) {
      errors.push(`${at}.${field}: kein ISO-Datum mit Z: ${entry}`);
    }
    checkType(member.type, entry, `${at}.${field}`, errors);
  }
  for (const field of Object.keys(value)) {
    if (!known.has(field)) errors.push(`${at}.${field}: unbekanntes Feld`);
  }
}

/** Alle Abweichungen von `typeName`; `Name[]` prüft eine Liste. */
export function schemaErrors(typeName: string, value: unknown): string[] {
  const errors: string[] = [];
  if (typeName.endsWith('[]')) {
    const name = typeName.slice(0, -2);
    if (!Array.isArray(value)) return [`${typeName}: Liste erwartet`];
    value.forEach((entry, index) =>
      checkInterface(name, entry, `${name}[${index}]`, errors),
    );
  } else {
    checkInterface(typeName, value, typeName, errors);
  }
  return errors;
}
