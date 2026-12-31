/**
 * @fileoverview Next-generation JavaScript/TypeScript SourceCode backed by `@eslint/jskit`.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const globals = require("globals");
const {
	ConfigCommentParser,
	Directive,
	VisitNodeStep,
} = require("@eslint/plugin-kit");
const jskit = require("./jskit-loader");
const { TokenStore } = require("./token-store");
const { traverse } = require("./traverser");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

const DECODED_NODES = Symbol.for("@eslint/jskit.decodedNodes");
const commentParser = new ConfigCommentParser();
const LINE_ENDING_PATTERN = /\r\n|[\r\n\u2028\u2029]/gu;
const DIRECTIVES_PATTERN =
	/^(?:eslint(?:-enable|-disable(?:(?:-next)?-line)?)?|exported|globals?)(?:\s|$)/u;
const LATEST_ECMA_YEAR = 2026;
const JUMP_STATEMENT_TYPES = new Set([
	"ReturnStatement",
	"ThrowStatement",
	"BreakStatement",
	"ContinueStatement",
]);
const GRAPH_NODE_TYPES = new Set([
	"Program",
	"FunctionDeclaration",
	"FunctionExpression",
	"ArrowFunctionExpression",
	"StaticBlock",
]);

const caches = Symbol("caches");
const configGlobalsCache = new WeakMap();
const enabledConfigGlobalNamesCache = new WeakMap();

/**
 * Checks whether a node is an execution-unit root in `FlowBufferReader`.
 * @param {Object} node AST node.
 * @returns {boolean} `true` if the node starts a control-flow graph.
 */
function isGraphStartingNode(node) {
	return (
		GRAPH_NODE_TYPES.has(node.type) ||
		(node.parent &&
			node.parent.type === "PropertyDefinition" &&
			node.parent.value === node)
	);
}

/**
 * Normalizes an ESLint global configuration value.
 * @param {boolean|string|null} configuredValue Raw global setting.
 * @returns {"readonly"|"writable"|"off"} Normalized permission.
 * @throws {Error} If the setting is invalid.
 */
function normalizeConfigGlobal(configuredValue) {
	switch (configuredValue) {
		case "off":
			return "off";

		case true:
		case "true":
		case "writeable":
		case "writable":
			return "writable";

		case null:
		case false:
		case "false":
		case "readable":
		case "readonly":
			return "readonly";

		default:
			throw new Error(
				`'${configuredValue}' is not a valid configuration for a global (use 'readonly', 'writable', or 'off')`,
			);
	}
}

/**
 * Resolves built-in ECMAScript globals for `languageOptions.ecmaVersion`.
 * @param {number|string|undefined} ecmaVersion Configured ECMAScript version.
 * @returns {Record<string, boolean>} Globals map.
 */
function getGlobalsForEcmaVersion(ecmaVersion) {
	if (ecmaVersion === void 0 || ecmaVersion === "latest") {
		return globals[`es${LATEST_ECMA_YEAR}`];
	}

	if (ecmaVersion === 3) {
		return globals.es3;
	}

	if (ecmaVersion === 5) {
		return globals.es5;
	}

	if (typeof ecmaVersion === "number") {
		if (ecmaVersion < 2015) {
			return globals[`es${ecmaVersion + 2009}`];
		}

		return globals[`es${ecmaVersion}`] ?? globals[`es${LATEST_ECMA_YEAR}`];
	}

	return globals[`es${LATEST_ECMA_YEAR}`];
}

/**
 * Gets cached enabled global names from a normalized config globals map.
 * @param {Record<string, "readonly"|"writable"|"off">} configGlobals Normalized globals.
 * @returns {string[]} Enabled global names.
 */
function getEnabledConfigGlobalNames(configGlobals) {
	let names = enabledConfigGlobalNamesCache.get(configGlobals);

	if (!names) {
		names = Object.keys(configGlobals).filter(
			name => configGlobals[name] !== "off",
		);
		enabledConfigGlobalNamesCache.set(configGlobals, names);
	}

	return names;
}

/**
 * Adds configured and inline globals to `scopeManager`.
 * @param {Object} scopeManager ESLint-compatible scope manager.
 * @param {Record<string, "readonly"|"writable"|"off">} [configGlobals] Config globals.
 * @param {Record<string, { comments: Array<Object>, value: string }>} [inlineGlobals] Inline globals.
 * @returns {void}
 */
function addDeclaredGlobals(
	scopeManager,
	configGlobals = Object.create(null),
	inlineGlobals = Object.create(null),
) {
	let finalGlobals = configGlobals;
	let names;

	if (Object.keys(inlineGlobals).length === 0) {
		names = getEnabledConfigGlobalNames(configGlobals);
	} else {
		finalGlobals = { __proto__: null, ...configGlobals };

		for (const [name, data] of Object.entries(inlineGlobals)) {
			finalGlobals[name] = data.value;
		}

		names = Object.keys(finalGlobals).filter(
			name => finalGlobals[name] !== "off",
		);
	}

	scopeManager.addGlobals(names);

	const globalScope = scopeManager.scopes[0];

	for (const name of names) {
		const variable = globalScope.set.get(name);

		if (variable) {
			variable.eslintImplicitGlobalSetting = configGlobals[name];
			variable.eslintExplicitGlobal = Boolean(inlineGlobals[name]);
			variable.eslintExplicitGlobalComments =
				inlineGlobals[name]?.comments;
			variable.writeable = finalGlobals[name] === "writable";
		}
	}
}

/**
 * Marks exported variables as used on the global scope.
 * @param {Object} globalScope Global scope object.
 * @param {Record<string, boolean>} variables Exported variable names.
 * @returns {void}
 */
function markExportedVariables(globalScope, variables) {
	for (const name of Object.keys(variables)) {
		const variable = globalScope.set.get(name);

		if (variable) {
			variable.eslintUsed = true;
			variable.eslintExported = true;
		}
	}
}

/**
 * Checks whether two nodes or tokens overlap.
 * @param {Object} first First node or token.
 * @param {Object} second Second node or token.
 * @returns {boolean} `true` if overlapping.
 */
function nodesOrTokensOverlap(first, second) {
	return (
		(first.range[0] <= second.range[0] &&
			first.range[1] >= second.range[0]) ||
		(second.range[0] <= first.range[0] && second.range[1] >= first.range[0])
	);
}

/**
 * Finds the line number for a character index via binary search.
 * @param {number[]} lineStartIndices Sorted line start offsets.
 * @param {number} target Character index.
 * @returns {number} 1-based line number.
 */
function findLineNumberBinarySearch(lineStartIndices, target) {
	let low = 0;
	let high = lineStartIndices.length;

	while (low < high) {
		const mid = (low + high) >>> 1;

		if (target < lineStartIndices[mid]) {
			high = mid;
		} else {
			low = mid + 1;
		}
	}

	return low;
}

//------------------------------------------------------------------------------
// Public Interface
//------------------------------------------------------------------------------

/**
 * SourceCode implementation for `@eslint/jsnext`, backed by `@eslint/jskit`.
 */
class JSNextSourceCode extends TokenStore {
	/**
	 * Cached traversal steps.
	 * @type {Array<VisitNodeStep>|undefined}
	 */
	#steps;

	/**
	 * Raw `@eslint/jskit` parse buffer.
	 * @type {ArrayBuffer|null}
	 */
	#parseBuffer;

	/**
	 * Raw `@eslint/jskit` scope buffer.
	 * @type {ArrayBuffer|null}
	 */
	#scopeBuffer;

	/**
	 * Cached `@eslint/jskit` `Scopes` view.
	 * @type {Object|null|undefined}
	 */
	#scopes;

	/**
	 * Cached `@eslint/jskit` `FlowBufferReader` view.
	 * @type {Object|null|undefined}
	 */
	#flow;

	/**
	 * Map from decoded ESTree node object to binary parse-buffer handle.
	 * @type {WeakMap<Object, number>|null|undefined}
	 */
	#nodeHandles;

	/**
	 * Map from graph-starting node handle to flow graph ID.
	 * @type {Map<number, number>|null|undefined}
	 */
	#graphByNode;

	/**
	 * Lazily materialized control flow graphs keyed by execution-unit AST node.
	 * @type {WeakMap<Object, Object>}
	 */
	#controlFlowGraphs = new WeakMap();

	/**
	 * Creates a new `JSNextSourceCode`.
	 * @param {Object} config SourceCode configuration.
	 * @param {string} config.text Source text (without BOM).
	 * @param {Object} config.ast Parsed ESTree `Program` node.
	 * @param {boolean} [config.hasBOM=false] Whether text originally had a UTF-8 BOM.
	 * @param {Object} [config.parserServices] Parser services.
	 * @param {Object} config.scopeManager Scope manager.
	 * @param {Record<string, readonly string[]>} [config.visitorKeys] Visitor keys.
	 * @param {ArrayBuffer|null} [config.parseBuffer=null] Binary AST buffer from `@eslint/jskit`.
	 * @param {ArrayBuffer|null} [config.scopeBuffer=null] Binary scope buffer from `@eslint/jskit`.
	 */
	constructor({
		text,
		ast,
		hasBOM = false,
		parserServices = {},
		scopeManager,
		visitorKeys = jskit.VISITOR_KEYS,
		parseBuffer = null,
		scopeBuffer = null,
	}) {
		super(ast.tokens ?? [], ast.comments ?? []);

		this[caches] = new Map([
			["scopes", new WeakMap()],
			["vars", new Map()],
			["configNodes", void 0],
			["isGlobalReference", new WeakMap()],
		]);

		const textHasBOM = text.charCodeAt(0) === 0xfeff;

		this.hasBOM = textHasBOM || Boolean(hasBOM);
		this.text = textHasBOM ? text.slice(1) : text;
		this.ast = ast;
		this.parserServices = parserServices;
		this.scopeManager = scopeManager;
		this.visitorKeys = visitorKeys;
		this.isESTree = ast.type === "Program";
		this.tokensAndComments = [
			...(ast.tokens ?? []),
			...(ast.comments ?? []),
		].sort((a, b) => a.range[0] - b.range[0]);

		this.#parseBuffer = parseBuffer;
		this.#scopeBuffer = scopeBuffer;

		this.lines = [];
		this.lineStartIndices = [0];

		let match;

		LINE_ENDING_PATTERN.lastIndex = 0;

		while ((match = LINE_ENDING_PATTERN.exec(this.text))) {
			this.lines.push(
				this.text.slice(this.lineStartIndices.at(-1), match.index),
			);
			this.lineStartIndices.push(match.index + match[0].length);
		}
		this.lines.push(this.text.slice(this.lineStartIndices.at(-1)));

		Object.freeze(this.lines);
	}

	/**
	 * Direct query view over `@eslint/jskit`'s binary scope buffer.
	 * @returns {Object|null} A `Scopes` instance or `null` if unavailable.
	 */
	get scopes() {
		if (this.#scopes === void 0) {
			this.#scopes = this.#scopeBuffer
				? new jskit.Scopes(this.#scopeBuffer, this.ast)
				: null;
		}

		return this.#scopes;
	}

	/**
	 * Direct query view over `@eslint/jskit`'s binary control flow graph buffer.
	 * @returns {Object|null} A `FlowBufferReader` instance or `null` if unavailable.
	 */
	get flow() {
		if (this.#flow === void 0) {
			if (this.#parseBuffer && this.#scopeBuffer) {
				const flowBuffer = jskit.createGraph(
					this.#parseBuffer,
					this.#scopeBuffer,
					{ text: this.text },
				);

				this.#flow = new jskit.FlowBufferReader(flowBuffer);
			} else {
				this.#flow = null;
			}
		}

		return this.#flow;
	}

	/**
	 * Builds the AST-node-to-binary-handle lookup map on first use.
	 * @returns {WeakMap<Object, number>} Map from decoded node to handle.
	 */
	#ensureNodeHandles() {
		if (this.#nodeHandles) {
			return this.#nodeHandles;
		}

		const map = new WeakMap();
		const record = Object.hasOwn(this.ast, DECODED_NODES)
			? this.ast[DECODED_NODES]
			: null;

		if (record) {
			const { nodes, nodesBase, nodeWords } = record;

			for (let idx = 1; idx < nodes.length; idx++) {
				const node = nodes[idx];

				if (node) {
					map.set(node, (nodesBase + idx * nodeWords) * 4);
				}
			}
		}

		this.#nodeHandles = map;
		return map;
	}

	/**
	 * Resolves the binary parse-buffer handle for an AST node.
	 * @param {Object} node AST node.
	 * @returns {number} Byte-offset handle, or `0` if unavailable.
	 */
	#handleOf(node) {
		return this.#ensureNodeHandles().get(node) ?? 0;
	}

	/**
	 * Resolves the flow graph ID owned by a graph-starting AST node.
	 * @param {number} handle Node handle.
	 * @returns {number} Graph ID, or `-1` if none.
	 */
	#graphIdOf(handle) {
		const flow = this.flow;

		if (!flow || handle === 0) {
			return -1;
		}

		if (!this.#graphByNode) {
			const map = new Map();

			for (let g = 0; g < flow.graphCount; g++) {
				map.set(flow.graphField(g, jskit.G_NODE), g);
			}

			this.#graphByNode = map;
		}

		return this.#graphByNode.get(handle) ?? -1;
	}

	/**
	 * Finds the block ID of an AST node, walking up ancestors for unvisited scaffolding/type nodes.
	 * @param {Object} node AST node.
	 * @returns {number} Block ID, or `-1` if unavailable.
	 */
	#blockOf(node) {
		const flow = this.flow;

		if (!flow) {
			return -1;
		}

		for (let current = node; current; current = current.parent) {
			const handle = this.#handleOf(current);

			if (handle !== 0) {
				const block = flow.blockOfNode(handle);

				if (block >= 0) {
					return block;
				}
			}
		}

		return -1;
	}

	/**
	 * Determines whether a statement list can complete normally past its end.
	 * @param {Array<Object>} statements Statement nodes.
	 * @param {Object} fallbackNode Node to fall back to when empty or declaration-only.
	 * @returns {boolean} `true` if execution can reach past the list.
	 */
	#isStatementListEndReachable(statements, fallbackNode) {
		for (let i = statements.length - 1; i >= 0; i--) {
			const stmt = statements[i];

			if (stmt.type !== "FunctionDeclaration") {
				return this.isEndReachable(stmt);
			}
		}

		return this.isReachable(fallbackNode);
	}

	/**
	 * Finds the `BF_LOOP_HEAD` block ID for a loop statement in `FlowBufferReader`.
	 * @param {Object} loopNode Loop AST node.
	 * @returns {number} Block ID, or `-1` if not found.
	 */
	#loopHeadBlockOf(loopNode) {
		const flow = this.flow;

		if (!flow) {
			return -1;
		}

		const directTarget =
			loopNode.type === "WhileStatement" ||
			loopNode.type === "ForStatement"
				? loopNode.test
				: loopNode.body;

		if (
			directTarget &&
			loopNode.type !== "ForInStatement" &&
			loopNode.type !== "ForOfStatement"
		) {
			const block = flow.blockOfNode(this.#handleOf(directTarget));

			if (block >= 0) {
				if (
					(flow.blockField(block, jskit.B_FLAGS) &
						jskit.BF_LOOP_HEAD) !==
					0
				) {
					return block;
				}

				// For `for (;;)` with no `test`, `test` precedes `body`.
				if (loopNode.type === "ForStatement" && !loopNode.test) {
					const predFirst = flow.blockField(
						block,
						jskit.B_PRED_FIRST,
					);
					const predCount = flow.blockField(
						block,
						jskit.B_PRED_COUNT,
					);

					for (let i = 0; i < predCount; i++) {
						const edge = flow.predecessorEdge(predFirst + i);
						const fromBlock = flow.edgeField(edge, jskit.E_FROM);

						if (
							(flow.blockField(fromBlock, jskit.B_FLAGS) &
								jskit.BF_LOOP_HEAD) !==
							0
						) {
							return fromBlock;
						}
					}
				}
			}

			return -1;
		}

		// `ForInStatement` / `ForOfStatement`: `head` -> (optional `resume`) -> `body`.
		const bodyBlock = flow.blockOfNode(this.#handleOf(loopNode.body));

		if (bodyBlock < 0) {
			return -1;
		}

		const queue = [bodyBlock];
		const visited = new Set(queue);

		for (let depth = 0; depth < 3 && queue.length > 0; depth++) {
			const next = [];

			for (const b of queue) {
				const predFirst = flow.blockField(b, jskit.B_PRED_FIRST);
				const predCount = flow.blockField(b, jskit.B_PRED_COUNT);

				for (let i = 0; i < predCount; i++) {
					const edge = flow.predecessorEdge(predFirst + i);

					if (
						(flow.edgeField(edge, jskit.E_FLAGS) &
							jskit.EF_BACK) !==
						0
					) {
						continue;
					}

					const fromBlock = flow.edgeField(edge, jskit.E_FROM);

					if (
						(flow.blockField(fromBlock, jskit.B_FLAGS) &
							jskit.BF_LOOP_HEAD) !==
						0
					) {
						return fromBlock;
					}

					if (!visited.has(fromBlock)) {
						visited.add(fromBlock);
						next.push(fromBlock);
					}
				}
			}

			queue.splice(0, queue.length, ...next);
		}

		return -1;
	}

	/**
	 * Splits text into lines.
	 * @param {string} text Source text.
	 * @returns {string[]} Lines array.
	 */
	static splitLines(text) {
		return text.split(LINE_ENDING_PATTERN);
	}

	/**
	 * Gets source text for a node or the entire file.
	 * @param {Object} [node] AST node or token.
	 * @param {number} [beforeCount] Extra chars before.
	 * @param {number} [afterCount] Extra chars after.
	 * @returns {string} Source slice.
	 */
	getText(node, beforeCount, afterCount) {
		if (node) {
			return this.text.slice(
				Math.max(node.range[0] - (beforeCount || 0), 0),
				node.range[1] + (afterCount || 0),
			);
		}

		return this.text;
	}

	/**
	 * Returns all lines of the file.
	 * @returns {string[]} Lines array.
	 */
	getLines() {
		return this.lines;
	}

	/**
	 * Returns all comments in the AST.
	 * @returns {Array<Object>} Comments array.
	 */
	getAllComments() {
		return this.ast.comments ?? [];
	}

	/**
	 * Gets the deepest AST node covering `index`.
	 * @param {number} index Character offset.
	 * @returns {Object|null} Deepest matching node or `null`.
	 */
	getNodeByRangeIndex(index) {
		let result = null;

		traverse(this.ast, {
			visitorKeys: this.visitorKeys,
			enter(node) {
				if (node.range[0] <= index && index < node.range[1]) {
					result = node;
				}
			},
			leave() {},
		});

		return result;
	}

	/**
	 * Checks whether whitespace exists between two nodes or tokens.
	 * @param {Object} first First node or token.
	 * @param {Object} second Second node or token.
	 * @returns {boolean} `true` if whitespace separates them.
	 */
	isSpaceBetween(first, second) {
		if (nodesOrTokensOverlap(first, second)) {
			return false;
		}

		const [startingNodeOrToken, endingNodeOrToken] =
			first.range[1] <= second.range[0]
				? [first, second]
				: [second, first];
		const firstToken =
			this.getLastToken(startingNodeOrToken) || startingNodeOrToken;
		const finalToken =
			this.getFirstToken(endingNodeOrToken) || endingNodeOrToken;
		let currentToken = firstToken;

		while (currentToken !== finalToken) {
			const nextToken = this.getTokenAfter(currentToken, {
				includeComments: true,
			});

			if (!nextToken) {
				return false;
			}

			if (currentToken.range[1] !== nextToken.range[0]) {
				return true;
			}

			currentToken = nextToken;
		}

		return false;
	}

	/* eslint-disable class-methods-use-this -- Required by @eslint/core SourceCode interface. */
	/**
	 * Returns the `loc` of a node or token.
	 * @param {Object} nodeOrToken Node or token.
	 * @returns {Object} Source location.
	 */
	getLoc(nodeOrToken) {
		return nodeOrToken.loc;
	}

	/**
	 * Returns the `range` of a node or token.
	 * @param {Object} nodeOrToken Node or token.
	 * @returns {[number, number]} Character range.
	 */
	getRange(nodeOrToken) {
		return nodeOrToken.range;
	}
	/* eslint-enable class-methods-use-this -- Re-enable class-methods-use-this. */

	/**
	 * Converts a character index into a `{ line, column }` pair.
	 * @param {number} index Character offset.
	 * @returns {{ line: number, column: number }} Location.
	 * @throws {TypeError|RangeError} When `index` is invalid or out of range.
	 */
	getLocFromIndex(index) {
		if (typeof index !== "number") {
			throw new TypeError("Expected `index` to be a number.");
		}

		if (index < 0 || index > this.text.length) {
			throw new RangeError(
				`Index out of range (requested index ${index}, but source text has length ${this.text.length}).`,
			);
		}

		if (index === this.text.length) {
			return {
				line: this.lines.length,
				column: this.lines.at(-1).length,
			};
		}

		const lineNumber =
			index >= this.lineStartIndices.at(-1)
				? this.lineStartIndices.length
				: findLineNumberBinarySearch(this.lineStartIndices, index);

		return {
			line: lineNumber,
			column: index - this.lineStartIndices[lineNumber - 1],
		};
	}

	/**
	 * Converts a `{ line, column }` location into a character index.
	 * @param {{ line: number, column: number }} loc Location.
	 * @returns {number} Character index.
	 * @throws {TypeError|RangeError} When `loc` is invalid or out of bounds.
	 */
	getIndexFromLoc(loc) {
		if (
			loc === null ||
			typeof loc !== "object" ||
			typeof loc.line !== "number" ||
			typeof loc.column !== "number"
		) {
			throw new TypeError(
				"Expected `loc` to be an object with numeric `line` and `column` properties.",
			);
		}

		if (loc.line <= 0) {
			throw new RangeError(
				`Line number out of range (line ${loc.line} requested). Line numbers should be 1-based.`,
			);
		}

		if (loc.line > this.lineStartIndices.length) {
			throw new RangeError(
				`Line number out of range (line ${loc.line} requested, but only ${this.lineStartIndices.length} lines present).`,
			);
		}

		if (loc.column < 0) {
			throw new RangeError(
				`Invalid column number (column ${loc.column} requested).`,
			);
		}

		const lineStartIndex = this.lineStartIndices[loc.line - 1];
		const lineEndIndex =
			loc.line === this.lineStartIndices.length
				? this.text.length
				: this.lineStartIndices[loc.line];
		const positionIndex = lineStartIndex + loc.column;

		if (
			(loc.line === this.lineStartIndices.length &&
				positionIndex > lineEndIndex) ||
			(loc.line < this.lineStartIndices.length &&
				positionIndex >= lineEndIndex)
		) {
			throw new RangeError(
				`Column number out of range (column ${loc.column} requested, but the length of line ${loc.line} is ${lineEndIndex - lineStartIndex}).`,
			);
		}

		return positionIndex;
	}

	/* eslint-disable class-methods-use-this -- Required by @eslint/core SourceCode interface. */
	/**
	 * Gets the parent of a node.
	 * @param {Object} node AST node.
	 * @returns {Object|null|undefined} Parent node.
	 */
	getParent(node) {
		return node.parent;
	}

	/**
	 * Gets all ancestors of a node from root to parent.
	 * @param {Object} node AST node.
	 * @returns {Array<Object>} Ancestors list.
	 * @throws {TypeError} If `node` is missing.
	 */
	getAncestors(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const ancestors = [];

		for (let ancestor = node.parent; ancestor; ancestor = ancestor.parent) {
			ancestors.push(ancestor);
		}

		return ancestors.reverse();
	}
	/* eslint-enable class-methods-use-this -- Re-enable class-methods-use-this. */

	/**
	 * Gets the scope enclosing `currentNode`.
	 * @param {Object} currentNode AST node.
	 * @returns {Object} Scope object.
	 * @throws {TypeError} If `currentNode` is missing.
	 */
	getScope(currentNode) {
		if (!currentNode) {
			throw new TypeError("Missing required argument: node.");
		}

		const cache = this[caches].get("scopes");
		const cachedScope = cache.get(currentNode);

		if (cachedScope) {
			return cachedScope;
		}

		const inner = currentNode.type !== "Program";

		for (let node = currentNode; node; node = node.parent) {
			const scope = this.scopeManager.acquire(node, inner);

			if (scope) {
				if (scope.type === "function-expression-name") {
					cache.set(currentNode, scope.childScopes[0]);
					return scope.childScopes[0];
				}

				cache.set(currentNode, scope);
				return scope;
			}
		}

		cache.set(currentNode, this.scopeManager.scopes[0]);
		return this.scopeManager.scopes[0];
	}

	/**
	 * Gets variables declared by `node`.
	 * @param {Object} node AST node.
	 * @returns {Array<Object>} Declared variables.
	 */
	getDeclaredVariables(node) {
		return this.scopeManager.getDeclaredVariables(node);
	}

	/**
	 * Checks whether an `Identifier` refers to an unshadowed configured global.
	 * @param {Object} node `Identifier` AST node.
	 * @returns {boolean} `true` if `node` references a configured global.
	 * @throws {TypeError} If `node` is missing.
	 */
	isGlobalReference(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const cache = this[caches].get("isGlobalReference");

		if (cache.has(node)) {
			return cache.get(node);
		}

		if (node.type !== "Identifier") {
			cache.set(node, false);
			return false;
		}

		const variable = this.scopeManager.scopes[0].set.get(node.name);

		if (!variable || variable.defs.length > 0) {
			cache.set(node, false);
			return false;
		}

		const result = variable.references.some(
			({ identifier }) => identifier === node,
		);

		cache.set(node, result);
		return result;
	}

	/**
	 * Checks whether an identifier is captured from an outer variable scope
	 * directly against `@eslint/jskit`'s binary scope buffer.
	 * @param {Object} node Identifier node.
	 * @returns {boolean} `true` if captured.
	 */
	isCapturedReference(node) {
		return Boolean(this.scopes?.isCapturedReference(node));
	}

	/**
	 * Returns `@eslint/jskit` `BINDING_ORIGIN_*` flags for an identifier.
	 * @param {Object} node Identifier node.
	 * @returns {number} Binding origin bitmask.
	 */
	getBindingOrigins(node) {
		return this.scopes ? this.scopes.getBindingOrigins(node) : 0;
	}

	/**
	 * Determines whether `node` is reachable via `@eslint/jskit`'s binary CFG.
	 * @param {Object} node AST node.
	 * @returns {boolean} `true` if reachable.
	 * @throws {TypeError} If `node` is missing.
	 */
	isReachable(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const flow = this.flow;

		if (!flow) {
			return true;
		}

		const handle = this.#handleOf(node);

		if (isGraphStartingNode(node)) {
			const graphId = this.#graphIdOf(handle);

			if (graphId >= 0) {
				const initial = flow.graphField(graphId, jskit.G_INITIAL);

				return (
					(flow.blockField(initial, jskit.B_FLAGS) &
						jskit.BF_REACHABLE) !==
					0
				);
			}

			return true;
		}

		const block = this.#blockOf(node);

		return (
			block < 0 ||
			(flow.blockField(block, jskit.B_FLAGS) & jskit.BF_REACHABLE) !== 0
		);
	}

	/**
	 * Determines whether control can reach past the end of `node`.
	 * @param {Object} node AST node.
	 * @returns {boolean} `true` if the end of `node` is reachable.
	 * @throws {TypeError} If `node` is missing.
	 */
	isEndReachable(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const flow = this.flow;

		if (!flow) {
			return true;
		}

		if (JUMP_STATEMENT_TYPES.has(node.type)) {
			return false;
		}

		if (isGraphStartingNode(node)) {
			const graphId = this.#graphIdOf(this.#handleOf(node));

			if (graphId >= 0) {
				const implicit = flow.graphField(graphId, jskit.G_IMPLICIT);

				return (
					implicit !== 0 &&
					(flow.blockField(implicit - 1, jskit.B_FLAGS) &
						jskit.BF_REACHABLE) !==
						0
				);
			}

			return true;
		}

		if (
			node.type === "SwitchCase" &&
			node.parent?.type === "SwitchStatement"
		) {
			const cases = node.parent.cases;
			const index = cases.indexOf(node);

			if (index >= 0 && index + 1 < cases.length) {
				const nextCaseBlock = flow.blockOfNode(
					this.#handleOf(cases[index + 1]),
				);

				if (nextCaseBlock >= 0) {
					const predFirst = flow.blockField(
						nextCaseBlock,
						jskit.B_PRED_FIRST,
					);
					const predCount = flow.blockField(
						nextCaseBlock,
						jskit.B_PRED_COUNT,
					);

					for (let i = 0; i < predCount; i++) {
						const edge = flow.predecessorEdge(predFirst + i);
						const kind =
							flow.edgeField(edge, jskit.E_FLAGS) &
							jskit.EDGE_KIND_MASK;

						if (kind === jskit.EK_NORMAL) {
							const fromBlock = flow.edgeField(
								edge,
								jskit.E_FROM,
							);

							return (
								(flow.blockField(fromBlock, jskit.B_FLAGS) &
									jskit.BF_REACHABLE) !==
								0
							);
						}
					}
				}
			}

			return this.#isStatementListEndReachable(node.consequent, node);
		}

		if (node.type === "BlockStatement") {
			return this.#isStatementListEndReachable(node.body, node);
		}

		if (node.type === "IfStatement") {
			if (!this.isReachable(node)) {
				return false;
			}

			if (!node.alternate) {
				return true;
			}

			return (
				this.isEndReachable(node.consequent) ||
				this.isEndReachable(node.alternate)
			);
		}

		return this.isReachable(node);
	}

	/**
	 * Determines whether a loop's second iteration is reachable via `@eslint/jskit`'s binary CFG.
	 * @param {Object} node Loop AST node.
	 * @returns {boolean} `true` if a back-edge from a reachable block targets the loop head.
	 * @throws {TypeError} If `node` is missing.
	 */
	isSecondIterationReachable(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const flow = this.flow;

		if (!flow) {
			return true;
		}

		const headBlock = this.#loopHeadBlockOf(node);

		if (headBlock < 0) {
			return false;
		}

		const predFirst = flow.blockField(headBlock, jskit.B_PRED_FIRST);
		const predCount = flow.blockField(headBlock, jskit.B_PRED_COUNT);

		for (let i = 0; i < predCount; i++) {
			const edge = flow.predecessorEdge(predFirst + i);

			if ((flow.edgeField(edge, jskit.E_FLAGS) & jskit.EF_BACK) !== 0) {
				const fromBlock = flow.edgeField(edge, jskit.E_FROM);

				if (
					(flow.blockField(fromBlock, jskit.B_FLAGS) &
						jskit.BF_REACHABLE) !==
					0
				) {
					return true;
				}
			}
		}

		return false;
	}

	/**
	 * Returns a normalized control flow graph for an execution-unit AST node
	 * backed by `@eslint/jskit`'s `FlowBufferReader`.
	 * @param {Object} node Execution-unit root node.
	 * @returns {Object|null} Control flow graph descriptor, or `null` if unavailable.
	 * @throws {TypeError} If `node` is missing.
	 */
	getControlFlowGraph(node) {
		if (!node) {
			throw new TypeError("Missing required argument: node.");
		}

		const flow = this.flow;

		if (!flow || !isGraphStartingNode(node)) {
			return null;
		}

		const cached = this.#controlFlowGraphs.get(node);

		if (cached) {
			return cached;
		}

		const graphId = this.#graphIdOf(this.#handleOf(node));

		if (graphId < 0) {
			return null;
		}

		const firstBlock = flow.graphField(graphId, jskit.G_FIRST_BLOCK);
		const blockCount = flow.graphField(graphId, jskit.G_BLOCK_COUNT);
		const blockMap = new Map();
		const blocks = [];

		for (let i = 0; i < blockCount; i++) {
			const globalId = firstBlock + i;
			const block = {
				id: i,
				reachable:
					(flow.blockField(globalId, jskit.B_FLAGS) &
						jskit.BF_REACHABLE) !==
					0,
				nextBlocks: [],
				prevBlocks: [],
				allPrevBlocks: [],
				startNode: null,
				startsOnExit: false,
			};

			blockMap.set(globalId, block);
			blocks.push(block);
		}

		const resumeTargetByCond = new Map();

		for (let i = 0; i < blockCount; i++) {
			const globalId = firstBlock + i;
			const block = blocks[i];
			const succFirst = flow.blockField(globalId, jskit.B_SUCC_FIRST);
			const succCount = flow.blockField(globalId, jskit.B_SUCC_COUNT);

			for (let s = 0; s < succCount; s++) {
				const edgeId = succFirst + s;
				const targetBlock = blockMap.get(
					flow.edgeField(edgeId, jskit.E_TO),
				);

				if (targetBlock) {
					block.nextBlocks.push(targetBlock);

					if (
						(flow.edgeField(edgeId, jskit.E_FLAGS) &
							jskit.EDGE_KIND_MASK) ===
						jskit.EK_RESUME
					) {
						const cond = flow.edgeField(edgeId, jskit.E_COND);

						if (cond !== 0) {
							resumeTargetByCond.set(cond, targetBlock);
						}
					}
				}
			}

			const predFirst = flow.blockField(globalId, jskit.B_PRED_FIRST);
			const predCount = flow.blockField(globalId, jskit.B_PRED_COUNT);

			for (let p = 0; p < predCount; p++) {
				const edge = flow.predecessorEdge(predFirst + p);
				const prevBlock = blockMap.get(
					flow.edgeField(edge, jskit.E_FROM),
				);

				if (prevBlock) {
					block.allPrevBlocks.push(prevBlock);
					if (prevBlock.reachable) {
						block.prevBlocks.push(prevBlock);
					}
				}
			}
		}

		const sourceCode = this;

		/**
		 * Resolves the containing control flow block for a node by walking up until a handle maps cleanly.
		 * @param {Object} targetNode AST node.
		 * @returns {Object|null} Control flow block descriptor or `null`.
		 */
		function resolveBlockFromHandleNode(targetNode) {
			for (
				let current = targetNode;
				current && current !== node.parent;
				current = current.parent
			) {
				const handle = sourceCode.#handleOf(current);

				if (handle !== 0) {
					const block = blockMap.get(flow.blockOfNode(handle));

					if (block) {
						return block;
					}
				}
			}

			return null;
		}

		/**
		 * Resolves entry control flow blocks for a node inside the unit.
		 * @param {Object} targetNode AST node.
		 * @returns {Array<Object>} Matching block descriptors.
		 */
		function resolveEnterBlocks(targetNode) {
			if (!targetNode) {
				return [];
			}

			/*
			 * Compound assignments (`a += await expr`) read `a` before
			 * evaluating `right`, whereas `@eslint/jskit` places the target
			 * handle in the post-RHS write block. Resolve the pre-RHS read
			 * block from the enclosing `AssignmentExpression`.
			 */
			if (
				targetNode.parent &&
				targetNode.parent.type === "AssignmentExpression" &&
				targetNode.parent.left === targetNode &&
				targetNode.parent.operator !== "="
			) {
				const parentBlock = resolveBlockFromHandleNode(
					targetNode.parent,
				);

				if (parentBlock) {
					return [parentBlock];
				}
			}

			const block = resolveBlockFromHandleNode(targetNode);

			return block ? [block] : [];
		}

		/**
		 * Resolves exit control flow blocks for a node inside the unit.
		 * @param {Object} targetNode AST node.
		 * @returns {Array<Object>} Matching block descriptors.
		 */
		function resolveExitBlocks(targetNode) {
			if (!targetNode) {
				return [];
			}

			let cursor = targetNode;

			while (cursor) {
				if (
					cursor.type === "AwaitExpression" ||
					cursor.type === "YieldExpression"
				) {
					const resumed = resumeTargetByCond.get(
						sourceCode.#handleOf(cursor),
					);

					if (resumed) {
						return [resumed];
					}
				}

				if (cursor.type === "BinaryExpression") {
					cursor = cursor.right;
				} else if (cursor.type === "LogicalExpression") {
					cursor = cursor.right;
				} else if (cursor.type === "SequenceExpression") {
					cursor = cursor.expressions.at(-1);
				} else {
					break;
				}
			}

			const block = resolveBlockFromHandleNode(cursor);

			return block ? [block] : [];
		}

		const initialGlobal = flow.graphField(graphId, jskit.G_INITIAL);
		const returnedList = flow.graphField(graphId, jskit.G_RETURNED);
		const thrownList = flow.graphField(graphId, jskit.G_THROWN);

		const cfg = {
			initialBlock: blockMap.get(initialGlobal) || blocks[0],
			returnedBlocks: flow
				.listItems(returnedList)
				.map(id => blockMap.get(id))
				.filter(Boolean),
			thrownBlocks: flow
				.listItems(thrownList)
				.map(id => blockMap.get(id))
				.filter(Boolean),
			blocks,
			getBlocks: resolveEnterBlocks,
			getExitBlocks: resolveExitBlocks,
		};

		this.#controlFlowGraphs.set(node, cfg);
		return cfg;
	}

	/**
	 * Marks a variable as used in the current scope.
	 * @param {string} name Variable name.
	 * @param {Object} [refNode] Closest AST node.
	 * @returns {boolean} `true` if found and marked.
	 */
	markVariableAsUsed(name, refNode = this.ast) {
		const currentScope = this.getScope(refNode);
		let initialScope = currentScope;

		if (
			currentScope.type === "global" &&
			currentScope.childScopes.length > 0 &&
			currentScope.childScopes[0].block === this.ast
		) {
			initialScope = currentScope.childScopes[0];
		}

		for (let scope = initialScope; scope; scope = scope.upper) {
			const variable = scope.variables.find(
				scopeVar => scopeVar.name === name,
			);

			if (variable) {
				variable.eslintUsed = true;
				return true;
			}
		}

		return false;
	}

	/**
	 * Returns inline configuration comment nodes.
	 * @returns {Array<Object>} Inline config comment tokens.
	 */
	getInlineConfigNodes() {
		let configNodes = this[caches].get("configNodes");

		if (configNodes) {
			return configNodes;
		}

		configNodes = (this.ast.comments ?? []).filter(comment => {
			if (comment.type === "Shebang" || comment.type === "Hashbang") {
				return false;
			}

			const directive = commentParser.parseDirective(comment.value);

			if (!directive || !DIRECTIVES_PATTERN.test(directive.label)) {
				return false;
			}

			return (
				comment.type !== "Line" ||
				/^eslint-disable-(?:next-)?line$/u.test(directive.label)
			);
		});

		this[caches].set("configNodes", configNodes);
		return configNodes;
	}

	/**
	 * Returns disable/enable directives parsed from comments.
	 * @returns {{ problems: Array<Object>, directives: Array<Directive> }} Parsed directives and errors.
	 */
	getDisableDirectives() {
		const cached = this[caches].get("disableDirectives");

		if (cached) {
			return cached;
		}

		const problems = [];
		const directives = [];

		this.getInlineConfigNodes().forEach(comment => {
			const {
				label,
				value,
				justification: justificationPart,
			} = commentParser.parseDirective(comment.value);

			if (
				comment.type === "Line" &&
				!/^eslint-disable-(?:next-)?line$/u.test(label)
			) {
				return;
			}

			if (
				label === "eslint-disable-line" &&
				comment.loc.start.line !== comment.loc.end.line
			) {
				problems.push({
					ruleId: null,
					message: `${label} comment should not span multiple lines.`,
					loc: comment.loc,
				});
				return;
			}

			switch (label) {
				case "eslint-disable":
				case "eslint-enable":
				case "eslint-disable-next-line":
				case "eslint-disable-line":
					directives.push(
						new Directive({
							type: label.slice("eslint-".length),
							node: comment,
							value,
							justification: justificationPart,
						}),
					);
					break;

				// no default
			}
		});

		const result = { problems, directives };

		this[caches].set("disableDirectives", result);
		return result;
	}

	/**
	 * Applies language options from ESLint core.
	 * @param {Object} languageOptions Resolved language options.
	 * @returns {void}
	 */
	applyLanguageOptions(languageOptions) {
		let configGlobals = configGlobalsCache.get(languageOptions);

		if (!configGlobals) {
			configGlobals = Object.assign(
				Object.create(null),
				getGlobalsForEcmaVersion(languageOptions.ecmaVersion),
				languageOptions.sourceType === "commonjs"
					? globals.commonjs
					: void 0,
				languageOptions.globals,
			);

			for (const [name, value] of Object.entries(configGlobals)) {
				configGlobals[name] = normalizeConfigGlobal(value);
			}

			configGlobalsCache.set(languageOptions, configGlobals);
		}

		this[caches].get("vars").set("configGlobals", configGlobals);
	}

	/**
	 * Applies inline `eslint`, `global`, and `exported` comments.
	 * @returns {{ configs: Array<Object>, problems: Array<Object> }} Inline rule configs and errors.
	 */
	applyInlineConfig() {
		const problems = [];
		const configs = [];
		const exportedVariables = Object.create(null);
		const inlineGlobals = Object.create(null);

		this.getInlineConfigNodes().forEach(comment => {
			const { label, value } = commentParser.parseDirective(
				comment.value,
			);

			switch (label) {
				case "exported":
					Object.assign(
						exportedVariables,
						commentParser.parseListConfig(value),
					);
					break;

				case "globals":
				case "global":
					for (const [id, idSetting] of Object.entries(
						commentParser.parseStringConfig(value),
					)) {
						let normalizedValue;

						try {
							normalizedValue = normalizeConfigGlobal(idSetting);
						} catch (err) {
							problems.push({
								ruleId: null,
								loc: comment.loc,
								message: err.message,
							});
							continue;
						}

						if (inlineGlobals[id]) {
							inlineGlobals[id].comments.push(comment);
							inlineGlobals[id].value = normalizedValue;
						} else {
							inlineGlobals[id] = {
								comments: [comment],
								value: normalizedValue,
							};
						}
					}
					break;

				case "eslint": {
					const parseResult =
						commentParser.parseJSONLikeConfig(value);

					if (parseResult.ok) {
						configs.push({
							config: {
								rules: parseResult.config,
							},
							loc: comment.loc,
						});
					} else {
						problems.push({
							ruleId: null,
							loc: comment.loc,
							message: parseResult.error.message,
						});
					}
					break;
				}

				case "eslint-env":
					problems.push({
						ruleId: null,
						loc: comment.loc,
						message:
							"/* eslint-env */ comments are no longer supported.",
					});
					break;

				// no default
			}
		});

		const varsCache = this[caches].get("vars");

		varsCache.set("inlineGlobals", inlineGlobals);
		varsCache.set("exportedVariables", exportedVariables);

		return { configs, problems };
	}

	/**
	 * Finalizes global variables and exported bindings before traversal.
	 * @returns {void}
	 */
	finalize() {
		const varsCache = this[caches].get("vars");
		const configGlobals = varsCache.get("configGlobals");
		const inlineGlobals = varsCache.get("inlineGlobals");
		const exportedVariables = varsCache.get("exportedVariables");
		const globalScope = this.scopeManager.scopes[0];

		addDeclaredGlobals(this.scopeManager, configGlobals, inlineGlobals);

		if (exportedVariables) {
			markExportedVariables(globalScope, exportedVariables);
		}
	}

	/**
	 * Traverses the AST and returns cached `VisitNodeStep`s without invoking `CodePathAnalyzer`.
	 * @returns {Array<VisitNodeStep>} Traversal steps.
	 */
	traverse() {
		if (this.#steps) {
			return this.#steps;
		}

		const steps = (this.#steps = []);

		traverse(this.ast, {
			visitorKeys: this.visitorKeys,
			enter(node, parent) {
				node.parent = parent;
				steps.push(
					new VisitNodeStep({
						target: node,
						phase: 1,
						args: [node],
					}),
				);
			},
			leave(node) {
				steps.push(
					new VisitNodeStep({
						target: node,
						phase: 2,
						args: [node],
					}),
				);
			},
		});

		return steps;
	}
}

module.exports = { JSNextSourceCode };
