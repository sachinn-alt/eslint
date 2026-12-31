/**
 * @fileoverview Next-generation JavaScript/TypeScript Language implementation powered by `@eslint/jskit`.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const jskit = require("./jskit-loader");
const { JSNextSourceCode } = require("./jsnext-source-code");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

const JAVASCRIPT_FILE = /\.[cm]?jsx?$/iu;
const JSX_FILE = /\.[jt]sx$/iu;
const DECLARATION_FILE = /\.d\.[cm]?ts$/iu;

const GLOBAL_VALUES = new Set([
	true,
	"true",
	"writable",
	"writeable",
	false,
	"false",
	"readonly",
	"readable",
	null,
	"off",
]);

/**
 * Checks whether a value is a non-null, non-array object.
 * @param {any} value Value to test.
 * @returns {boolean} `true` if plain/object-like and non-array.
 */
function isNonArrayObject(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates `languageOptions.globals`.
 * @param {any} globalsObj Configured globals map.
 * @returns {void}
 * @throws {TypeError} When invalid.
 */
function validateGlobals(globalsObj) {
	if (!isNonArrayObject(globalsObj)) {
		throw new TypeError('Key "globals": Expected an object.');
	}

	for (const key of Object.keys(globalsObj)) {
		if (key === "__proto__") {
			continue;
		}

		if (key !== key.trim()) {
			throw new TypeError(
				`Key "globals": Global "${key}" has leading or trailing whitespace.`,
			);
		}

		if (!GLOBAL_VALUES.has(globalsObj[key])) {
			throw new TypeError(
				`Key "globals": Key "${key}": Expected "readonly", "writable", or "off".`,
			);
		}
	}
}

/**
 * Resolves `dialect` from fixed language setting, `languageOptions`, or file extension.
 * @param {"js"|"ts"|undefined} defaultDialect Fixed dialect if set on language.
 * @param {Object} languageOptions Language options.
 * @param {string|undefined} filePath Virtual file path.
 * @returns {"js"|"ts"} Resolved dialect.
 */
function resolveDialect(defaultDialect, languageOptions, filePath) {
	if (languageOptions.dialect) {
		return languageOptions.dialect;
	}

	if (languageOptions.parserOptions?.dialect) {
		return languageOptions.parserOptions.dialect;
	}

	if (defaultDialect) {
		return defaultDialect;
	}

	if (filePath) {
		return JAVASCRIPT_FILE.test(filePath) ? "js" : "ts";
	}

	return "js";
}

/**
 * Resolves `jsx` from fixed language setting, `languageOptions`, or file extension.
 * @param {boolean|undefined} defaultJsx Fixed JSX flag if set on language.
 * @param {Object} languageOptions Language options.
 * @param {string|undefined} filePath Virtual file path.
 * @returns {boolean} Resolved JSX setting.
 */
function resolveJsx(defaultJsx, languageOptions, filePath) {
	if (languageOptions.jsx !== void 0) {
		return languageOptions.jsx;
	}

	if (languageOptions.parserOptions?.ecmaFeatures?.jsx !== void 0) {
		return languageOptions.parserOptions.ecmaFeatures.jsx;
	}

	if (defaultJsx !== void 0) {
		return defaultJsx;
	}

	return Boolean(filePath && JSX_FILE.test(filePath));
}

//------------------------------------------------------------------------------
// Public Interface
//------------------------------------------------------------------------------

/**
 * `@eslint/core` Language implementation backed by `@eslint/jskit`.
 */
class JSNextLanguage {
	/**
	 * File type read by ESLint.
	 * @type {"text"}
	 */
	fileType = "text";

	/**
	 * 1-based line start.
	 * @type {1}
	 */
	lineStart = 1;

	/**
	 * 0-based column start.
	 * @type {0}
	 */
	columnStart = 0;

	/**
	 * AST node discriminator property name.
	 * @type {"type"}
	 */
	nodeTypeKey = "type";

	/**
	 * Combined JS and TypeScript visitor keys from `@eslint/jskit`.
	 * @type {Record<string, readonly string[]>}
	 */
	visitorKeys = jskit.VISITOR_KEYS;

	/**
	 * Default language options.
	 * @type {Object}
	 */
	defaultLanguageOptions = {
		sourceType: "module",
		parserOptions: {},
	};

	/**
	 * Fixed dialect when configured for a specific language variant.
	 * @type {"js"|"ts"|undefined}
	 */
	#dialect;

	/**
	 * Fixed JSX flag when configured for a specific language variant.
	 * @type {boolean|undefined}
	 */
	#jsx;

	/**
	 * Creates a new `JSNextLanguage`.
	 * @param {Object} [options] Variant configuration.
	 * @param {"js"|"ts"} [options.dialect] Fixed dialect.
	 * @param {boolean} [options.jsx] Fixed JSX setting.
	 */
	constructor({ dialect, jsx } = {}) {
		this.#dialect = dialect;
		this.#jsx = jsx;
	}

	/* eslint-disable class-methods-use-this -- Required by @eslint/core Language interface. */
	/**
	 * Validates language options for `@eslint/jsnext`.
	 * @param {Object} languageOptions Language options object.
	 * @returns {void}
	 * @throws {TypeError} When any option has an invalid shape or value.
	 */
	validateLanguageOptions(languageOptions) {
		if (!isNonArrayObject(languageOptions)) {
			throw new TypeError("Expected an object.");
		}

		const {
			sourceType,
			dialect,
			jsx,
			declaration,
			lib,
			ecmaVersion,
			globals,
			parserOptions,
			...otherOptions
		} = languageOptions;

		if (
			"sourceType" in languageOptions &&
			(typeof sourceType !== "string" ||
				!/^(?:script|module|commonjs)$/u.test(sourceType))
		) {
			throw new TypeError(
				'Key "sourceType": Expected "script", "module", or "commonjs".',
			);
		}

		if (
			"dialect" in languageOptions &&
			dialect !== "js" &&
			dialect !== "ts"
		) {
			throw new TypeError('Key "dialect": Expected "js" or "ts".');
		}

		if ("jsx" in languageOptions && typeof jsx !== "boolean") {
			throw new TypeError('Key "jsx": Expected a boolean.');
		}

		if (
			"declaration" in languageOptions &&
			typeof declaration !== "boolean"
		) {
			throw new TypeError('Key "declaration": Expected a boolean.');
		}

		if (
			"lib" in languageOptions &&
			(!Array.isArray(lib) || lib.some(item => typeof item !== "string"))
		) {
			throw new TypeError('Key "lib": Expected an array of strings.');
		}

		if (
			"ecmaVersion" in languageOptions &&
			typeof ecmaVersion !== "number" &&
			ecmaVersion !== "latest"
		) {
			throw new TypeError(
				'Key "ecmaVersion": Expected a number or "latest".',
			);
		}

		if ("globals" in languageOptions) {
			validateGlobals(globals);
		}

		if (
			"parserOptions" in languageOptions &&
			!isNonArrayObject(parserOptions)
		) {
			throw new TypeError('Key "parserOptions": Expected an object.');
		}

		const extraKeys = Object.keys(otherOptions);

		if (extraKeys.length > 0) {
			throw new TypeError(`Unexpected key "${extraKeys[0]}" found.`);
		}
	}
	/* eslint-enable class-methods-use-this -- Re-enable class-methods-use-this. */

	/**
	 * Normalizes language options.
	 * @param {Object} languageOptions Language options object.
	 * @returns {Object} Normalized language options.
	 */
	normalizeLanguageOptions(languageOptions) {
		const parserOptions = { ...languageOptions.parserOptions };

		if (languageOptions.sourceType) {
			parserOptions.sourceType = languageOptions.sourceType;
		}

		if (this.#dialect !== void 0 && parserOptions.dialect === void 0) {
			parserOptions.dialect = this.#dialect;
		}

		if (languageOptions.dialect !== void 0) {
			parserOptions.dialect = languageOptions.dialect;
		}

		if (languageOptions.declaration !== void 0) {
			parserOptions.declaration = languageOptions.declaration;
		}

		if (languageOptions.lib !== void 0) {
			parserOptions.lib = languageOptions.lib;
		}

		const jsx =
			languageOptions.jsx ?? parserOptions.ecmaFeatures?.jsx ?? this.#jsx;

		if (jsx !== void 0) {
			parserOptions.ecmaFeatures = {
				...parserOptions.ecmaFeatures,
				jsx,
			};
		}

		return {
			...languageOptions,
			parserOptions,
		};
	}

	/* eslint-disable class-methods-use-this -- Required by @eslint/core Language interface. */
	/**
	 * Evaluates ESQuery selector classes against JavaScript/TypeScript AST nodes.
	 * @param {string} className Selector class name.
	 * @param {Object} node AST node.
	 * @param {Array<Object>} ancestry Ancestry nodes.
	 * @returns {boolean} `true` if `node` matches `className`.
	 * @throws {Error} When `className` is unknown.
	 */
	matchesSelectorClass(className, node, ancestry) {
		switch (className.toLowerCase()) {
			case "statement":
				if (node.type.slice(-9) === "Statement") {
					return true;
				}

			// fallthrough

			case "declaration":
				return node.type.slice(-11) === "Declaration";

			case "pattern":
				if (node.type.slice(-7) === "Pattern") {
					return true;
				}

			// fallthrough

			case "expression":
				return (
					node.type.slice(-10) === "Expression" ||
					node.type.slice(-7) === "Literal" ||
					(node.type === "Identifier" &&
						(ancestry.length === 0 ||
							ancestry[0].type !== "MetaProperty")) ||
					node.type === "MetaProperty"
				);

			case "function":
				return (
					node.type === "FunctionDeclaration" ||
					node.type === "FunctionExpression" ||
					node.type === "ArrowFunctionExpression"
				);

			default:
				throw new Error(`Unknown class name: ${className}`);
		}
	}
	/* eslint-enable class-methods-use-this -- Re-enable class-methods-use-this. */

	/**
	 * Parses a file via `@eslint/jskit`.
	 * @param {Object} file Virtual file from ESLint.
	 * @param {Object} options Parse context.
	 * @param {Object} options.languageOptions Resolved language options.
	 * @returns {Object} Parse result (`{ ok: true, ... }` or `{ ok: false, errors }`).
	 */
	parse(file, { languageOptions }) {
		const { body: text, path: filePath } = file;
		const sourceType = languageOptions.sourceType ?? "module";
		const dialect = resolveDialect(
			this.#dialect,
			languageOptions,
			filePath,
		);
		const jsx = resolveJsx(this.#jsx, languageOptions, filePath);
		const declaration =
			languageOptions.declaration ??
			languageOptions.parserOptions?.declaration ??
			Boolean(filePath && DECLARATION_FILE.test(filePath));
		const lib =
			languageOptions.lib ??
			languageOptions.parserOptions?.lib ??
			(dialect === "ts" ? void 0 : []);
		const globalReturn = Boolean(
			languageOptions.parserOptions?.ecmaFeatures?.globalReturn,
		);
		const impliedStrict = Boolean(
			languageOptions.parserOptions?.ecmaFeatures?.impliedStrict,
		);

		const parserOptions = {
			...languageOptions.parserOptions,
			sourceType,
			dialect,
			declaration,
			lib,
			ecmaFeatures: {
				...languageOptions.parserOptions?.ecmaFeatures,
				jsx,
			},
			filePath,
		};

		try {
			const { ast, scopeManager, visitorKeys } =
				jskit.eslintParser.parseForESLint(text, parserOptions);

			const parseBuffer = jskit.parse(text, {
				sourceType,
				jsx,
				dialect,
				tokens: true,
			});
			const scopeBuffer = jskit.analyze(parseBuffer, {
				sourceType,
				dialect,
				lib,
				libReferences: "types",
				jsx,
				globalReturn,
				impliedStrict,
				ignoreEval: true,
			});

			return {
				ok: true,
				ast,
				scopeManager,
				visitorKeys,
				parseBuffer,
				scopeBuffer,
				parserServices: {},
			};
		} catch (ex) {
			return {
				ok: false,
				errors: [
					{
						message: ex.message,
						line: ex.lineNumber ?? ex.line ?? 1,
						column: ex.column ?? 1,
					},
				],
			};
		}
	}

	/* eslint-disable class-methods-use-this -- Required by @eslint/core Language interface. */
	/**
	 * Creates a `JSNextSourceCode` instance from the parse result.
	 * @param {Object} file Virtual file.
	 * @param {Object} parseResult Successful parse result.
	 * @returns {JSNextSourceCode} SourceCode instance.
	 */
	createSourceCode(file, parseResult) {
		return new JSNextSourceCode({
			text: file.body,
			ast: parseResult.ast,
			hasBOM: file.bom,
			parserServices: parseResult.parserServices,
			scopeManager: parseResult.scopeManager,
			visitorKeys: parseResult.visitorKeys,
			parseBuffer: parseResult.parseBuffer,
			scopeBuffer: parseResult.scopeBuffer,
		});
	}
	/* eslint-enable class-methods-use-this -- Re-enable class-methods-use-this. */
}

module.exports = { JSNextLanguage };
