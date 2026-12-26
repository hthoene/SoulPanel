// Finds the texts of the site in its code: those that can be translated, and those somebody forgot.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export type Found = {
  /** Each text, with the one for a single thing if it is about a number. */
  readonly texts: ReadonlyMap<string, string | null>;
  /** Texts people would read that no function of `src/text.ts` gives. */
  readonly bare: readonly string[];
};

const root = new URL('../src/', import.meta.url).pathname;

/** Attributes people see or hear. */
const SEEN =
  /^(label|title|heading|description|placeholder|help|note|action|back|legend|hint|caption|searchLabel|emptyMessage|event|summary|text|[a-z]+Label|aria-(label|description|roledescription|valuetext))$/;
/** A word, and not a sign, a class or a command. */
const isText = (text: string) =>
  !/^image\/\w+$/.test(text) &&
  /[A-Za-z]{2}/.test(text) &&
  !/^\/|^[a-z0-9:…_-]+$/.test(text.trim());
/** Names and commands are the same in every language. */
const NAMES = new Set(['SoulPanel', 'Ctrl K', 'SoulPanel » ']);

export function findTexts(): Found {
  const texts = new Map<string, string | null>();
  const bare: string[] = [];
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(
    // The demo is not delivered.
    (name) => /\.tsx?$/.test(name) && !name.startsWith('demo') && name !== 'text.ts',
  );
  for (const name of files.toSorted()) {
    const source = ts.createSourceFile(
      name,
      readFileSync(join(root, name), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      name.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const forgot = (node: ts.Node, text: string) => {
      if (!isText(text) || NAMES.has(text.trim())) return;
      const { line } = source.getLineAndCharacterOfPosition(node.getStart());
      bare.push(`${name}:${line + 1}: ${text.trim().replace(/\s+/g, ' ')}`);
    };
    /** Every text a value can become, but not what is called to make it. */
    const look = (node: ts.Node | undefined): void => {
      if (!node) return;
      if (ts.isStringLiteralLike(node)) forgot(node, node.text);
      else if (ts.isTemplateExpression(node)) {
        forgot(
          node,
          [node.head, ...node.templateSpans.map((span) => span.literal)]
            .map((part) => part.text)
            .join('…'),
        );
      } else if (ts.isConditionalExpression(node)) {
        look(node.whenTrue);
        look(node.whenFalse);
      } else if (ts.isBinaryExpression(node)) {
        look(node.left);
        look(node.right);
      } else if (ts.isParenthesizedExpression(node) || ts.isJsxExpression(node))
        look(node.expression);
    };
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const [first, second, third] = node.arguments;
        const word = node.expression.text;
        const literal = (part: ts.Node | undefined): readonly string[] =>
          part && ts.isStringLiteralLike(part)
            ? [part.text]
            : part && ts.isConditionalExpression(part)
              ? [...literal(part.whenTrue), ...literal(part.whenFalse)]
              : [];
        if (word === 't' || word === 'rich' || word === 'later') {
          for (const text of literal(first)) texts.set(text, null);
        }
        if (word === 'plural') {
          const [one] = literal(second);
          for (const text of literal(third)) texts.set(text, one ?? null);
        }
      } else if (ts.isJsxText(node)) forgot(node, node.text);
      else if (ts.isJsxAttribute(node) && SEEN.test(node.name.getText())) look(node.initializer);
      else if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) look(node.expression);
      else if (ts.isPropertyAssignment(node) && SEEN.test(node.name.getText()))
        look(node.initializer);
      else if (ts.isReturnStatement(node)) look(node.expression);
      else if (ts.isNewExpression(node) && node.expression.getText() === 'NoAnswer')
        look(node.arguments?.[0]);
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { texts, bare };
}
