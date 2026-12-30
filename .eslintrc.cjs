// A quoted JSON path key (e.g. content->>'_id') is read by PostgREST as
// part of the key name, so the filter matches no row (incident: PR #514).
const quotedJsonPathKeyMessage =
  "Do not quote JSON path keys in database filters (e.g. \"content->>'_id'\"): PostgREST reads the quotes as part of the key name and matches no row; use the unquoted form (e.g. content->>_id) (incident: PR #514).";
// A one-shot boundingBox() read can land mid re-render and return null
// (the moved-token race behind #600); the polling helper in e2e/token-map.ts
// is the only place a bare boundingBox() may live (ticket #986).
const boundingBoxMessage =
  "Do not use a one-shot boundingBox() read outside the polling helper: it can race a re-render and return null (#600). Use expectTokenInHex/expectTokenInHexSoon from e2e/token-map.ts, the only place a bare boundingBox() may live, or mark this line eslint-disable-line with why a single read is safe (e.g. the element is static).";
const quotedJsonPathKeySyntax = [
  {
    selector: "Literal[value=/->>?'/]",
    message: quotedJsonPathKeyMessage,
  },
  {
    selector: "TemplateElement[value.cooked=/->>?'/]",
    message: quotedJsonPathKeyMessage,
  },
];
// A hand-built "(ref: ...)" failure text bypasses withReference, the one
// place that shape is built (incident #1259: three new failure messages
// copied the string by hand). The selector matches the template chunk
// "(ref: " wherever it appears; conversationFailure.ts (withReference
// itself) and errorReference.ts (its console log line) are exempt below.
const handBuiltReferenceMessage =
  "Build the reference text with withReference(message, ref) from components/shared/Conversation/conversationFailure.";
const handBuiltReferenceSyntax = [
  {
    selector: "TemplateElement[value.raw=/\\(ref: /]",
    message: handBuiltReferenceMessage,
  },
];

module.exports = {
  root: true,
  env: { browser: true, es2020: true },
  extends: [
    "eslint:recommended",
    "plugin:@typescript-eslint/recommended",
    "plugin:react/recommended",
    "plugin:react-hooks/recommended",
  ],
  ignorePatterns: ["dist", ".eslintrc.cjs"],
  parser: "@typescript-eslint/parser",
  plugins: ["react-refresh", "react"],
  rules: {
    "react-refresh/only-export-components": [
      "warn",
      { allowConstantExport: true },
    ],
    "react/react-in-jsx-scope": 0,
    // Firebase was removed (spec #11): no Firebase import may return.
    // Supabase is an implementation detail of the data layer. Stores, pages,
    // components and other app code must use app-owned types
    // (see src/api-calls/helpers.type.ts) — the data layer converts at its
    // edge.
    "no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["firebase", "firebase/*"],
            message:
              "Firebase was removed. Use the Supabase-backed data layer (src/api-calls) instead.",
          },
          {
            group: ["@supabase/*"],
            message:
              "Supabase imports are only allowed in the data layer (src/api-calls) and src/config/supabase.config.ts. Use app-owned types instead.",
          },
        ],
      },
    ],
  },
  overrides: [
    {
      // A bare console.error/warn logs whole error objects (a PostgrestError's
      // `details` can hold post text), and log/debug/info are just as
      // unreviewed. Use logError/logWarning from functions/errorReference,
      // which log a safe summary (ticket #176, PR #186 review).
      files: ["src/**/*.{ts,tsx}"],
      excludedFiles: [
        "src/functions/errorReference.ts",
        "src/components/shared/Conversation/conversationFailure.ts",
        "src/**/*.test.{ts,tsx}",
        "src/**/__tests__/**",
      ],
      rules: {
        "no-restricted-syntax": [
          "error",
          {
            selector:
              "CallExpression[callee.object.name='console'][callee.property.name=/^(error|warn|log|debug|info)$/]",
            message:
              "Use logError/logWarning from functions/errorReference instead of a bare console.error/console.warn/console.log/console.debug/console.info.",
          },
          {
            // The computed form too: console["error"](...) gets past a
            // property-name match alone.
            selector:
              "CallExpression[callee.object.name='console'][callee.computed=true][callee.property.value=/^(error|warn|log|debug|info)$/]",
            message:
              "Use logError/logWarning from functions/errorReference instead of a bare console.error/console.warn/console.log/console.debug/console.info.",
          },
          {
            selector:
              "MemberExpression[object.name='console'][property.name=/^(error|warn|log|debug|info)$/]:not(CallExpression > MemberExpression.callee)",
            message:
              "Do not pass console.error/console.warn/console.log/console.debug/console.info as a callback; use logError/logWarning from functions/errorReference.",
          },
          {
            // The computed form of the same, e.g. .catch(console["error"]).
            selector:
              "MemberExpression[object.name='console'][computed=true][property.value=/^(error|warn|log|debug|info)$/]:not(CallExpression > MemberExpression.callee)",
            message:
              "Do not pass console.error/console.warn/console.log/console.debug/console.info as a callback; use logError/logWarning from functions/errorReference.",
          },
          ...quotedJsonPathKeySyntax,
          ...handBuiltReferenceSyntax,
        ],
      },
    },
    {
      // The same ban for the Supabase edge functions (ticket #183): a bare
      // console call there could log ids, URLs or secrets. Server error
      // lines go through logServerError from _shared/ai/log, which mints
      // a reference and sanitizes every fragment. Exempt files: the log
      // helper itself, and the unit tests (which assert on captured log
      // calls).
      files: ["supabase/functions/**/*.ts"],
      excludedFiles: [
        "supabase/functions/_shared/ai/log.ts",
        "supabase/functions/**/*.test.ts",
      ],
      rules: {
        "no-restricted-syntax": [
          "error",
          {
            selector:
              "CallExpression[callee.object.name='console'][callee.property.name=/^(error|warn|log|debug|info)$/]",
            message:
              "Use logServerError from _shared/ai/log instead of a bare console.error/console.warn/console.log/console.debug/console.info.",
          },
          {
            // The computed form too: console["error"](...) gets past a
            // property-name match alone.
            selector:
              "CallExpression[callee.object.name='console'][callee.computed=true][callee.property.value=/^(error|warn|log|debug|info)$/]",
            message:
              "Use logServerError from _shared/ai/log instead of a bare console.error/console.warn/console.log/console.debug/console.info.",
          },
          {
            selector:
              "MemberExpression[object.name='console'][property.name=/^(error|warn|log|debug|info)$/]:not(CallExpression > MemberExpression.callee)",
            message:
              "Do not pass console.error/console.warn/console.log/console.debug/console.info as a callback; use logServerError from _shared/ai/log.",
          },
          {
            // The computed form of the same, e.g. .catch(console["error"]).
            selector:
              "MemberExpression[object.name='console'][computed=true][property.value=/^(error|warn|log|debug|info)$/]:not(CallExpression > MemberExpression.callee)",
            message:
              "Do not pass console.error/console.warn/console.log/console.debug/console.info as a callback; use logServerError from _shared/ai/log.",
          },
          {
            // A catch whose only statement sets a flag to true (#604):
            // the error is swallowed with no log, rethrow or
            // signal.aborted test, so a failure reads as a hang-up
            // (the shape behind #591 and #599). A genuine hang-up
            // disables this line with its reason.
            selector:
              "CatchClause > BlockStatement > ExpressionStatement:first-child:last-child > AssignmentExpression[operator='='][right.value=true]",
            message:
              "A catch that only sets a flag to true swallows the error with no log, rethrow or signal.aborted test (#604): log it with a reference, rethrow, or test the abort signal — or disable this line with the reason this failure is a hang-up.",
          },
          ...quotedJsonPathKeySyntax,
          ...handBuiltReferenceSyntax,
        ],
      },
    },
    {
      // The quoted-JSON-key ban above applies to the files the console bans
      // exempt too (tests and the log helpers): a mocked test asserting
      // the quoted form would pass while the query matches no row (PR #514).
      files: [
        "src/**/*.test.{ts,tsx}",
        "src/**/__tests__/**/*.{ts,tsx}",
        "src/functions/errorReference.ts",
        "supabase/functions/**/*.test.ts",
        "supabase/functions/gm-assistant/log.ts",
      ],
      rules: {
        "no-restricted-syntax": ["error", ...quotedJsonPathKeySyntax],
      },
    },
    {
      // The data layer may use Supabase, but Firebase stays banned
      // everywhere (spec #11 removed it completely). The browser tests
      // (spec #9, ticket #107) sign people in through the Auth Admin API
      // like the data-layer test harness does, so they need Supabase too.
      files: [
        "src/api-calls/**/*",
        "src/config/supabase.config.ts",
        "e2e/**/*",
        "playwright.config.ts",
      ],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: ["firebase", "firebase/*"],
                message:
                  "Firebase was removed. Use the Supabase-backed data layer (src/api-calls) instead.",
              },
            ],
          },
        ],
      },
    },
    {
      // A one-shot boundingBox() read can land mid re-render and return
      // null (the moved-token race behind #600). The polling helper in
      // the shared token-map module (#603) is the only place a bare
      // boundingBox() may live; anywhere else, poll, or disable this
      // line with why a single read is safe (e.g. the element is static).
      files: ["e2e/**/*.{ts,tsx}"],
      excludedFiles: ["e2e/token-map.ts"],
      rules: {
        "no-restricted-syntax": [
          "error",
          {
            selector: "CallExpression[callee.property.name='boundingBox']",
            message: boundingBoxMessage,
          },
          {
            // The computed form too: locator["boundingBox"]() gets past a
            // property-name match alone.
            selector:
              "CallExpression[callee.computed=true][callee.property.value='boundingBox']",
            message: boundingBoxMessage,
          },
          {
            // The template-literal computed form too:
            // locator[`boundingBox`]() (ticket #986 review).
            selector:
              "CallExpression[callee.computed=true][callee.property.type='TemplateLiteral'] TemplateElement[value.cooked='boundingBox']",
            message: boundingBoxMessage,
          },
        ],
      },
    },
    {
      // Browser specs import `test` only from the shared fixture
      // (e2e/test.ts), which fails a test on any page console error
      // (ticket #532). Type-only imports from @playwright/test stay
      // allowed; the Firebase ban above still applies to specs.
      files: ["e2e/*.spec.ts"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "@playwright/test",
                importNames: ["test"],
                message:
                  "Import test (and expect) from ./test, the shared fixture that fails a test on any page console error (ticket #532), not from @playwright/test directly.",
              },
            ],
            patterns: [
              {
                group: ["firebase", "firebase/*"],
                message:
                  "Firebase was removed. Use the Supabase-backed data layer (src/api-calls) instead.",
              },
            ],
          },
        ],
      },
    },
  ],
  settings: {
    react: {
      version: "detect",
    },
  },
};
