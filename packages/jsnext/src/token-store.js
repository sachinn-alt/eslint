/**
 * @fileoverview Standalone TokenStore implementation for `@eslint/jsnext`.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const { isCommentToken } = require("@eslint-community/eslint-utils");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

const TOKENS = Symbol("tokens");
const COMMENTS = Symbol("comments");
const TOKENS_AND_COMMENTS = Symbol("tokensAndComments");

/**
 * Merges two range-sorted lists of tokens and comments.
 * @param {Array<Object>} tokens Sorted tokens.
 * @param {Array<Object>} comments Sorted comments.
 * @returns {Array<Object>} Merged array sorted by `range[0]`.
 */
function sortedMerge(tokens, comments) {
	const result = [];
	let ti = 0;
	let ci = 0;

	while (ti < tokens.length || ci < comments.length) {
		if (
			ci >= comments.length ||
			(ti < tokens.length && tokens[ti].range[0] < comments[ci].range[0])
		) {
			result.push(tokens[ti++]);
		} else {
			result.push(comments[ci++]);
		}
	}

	return result;
}

/**
 * Binary-searches the first index in `list` with `item.range[0] >= offset`.
 * @param {Array<Object>} list Sorted token/comment list.
 * @param {number} offset Target start offset.
 * @returns {number} Insertion index.
 */
function lowerBoundStart(list, offset) {
	let low = 0;
	let high = list.length;

	while (low < high) {
		const mid = (low + high) >>> 1;

		if (list[mid].range[0] < offset) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}

	return low;
}

/**
 * Binary-searches the first index in `list` with `item.range[1] > offset`.
 * @param {Array<Object>} list Sorted token/comment list.
 * @param {number} offset Target end offset.
 * @returns {number} First index past `offset`.
 */
function upperBoundEnd(list, offset) {
	let low = 0;
	let high = list.length;

	while (low < high) {
		const mid = (low + high) >>> 1;

		if (list[mid].range[1] <= offset) {
			low = mid + 1;
		} else {
			high = mid;
		}
	}

	return low;
}

/**
 * Normalizes ESLint's cursor options for single-token queries (`skip` shorthand).
 * @param {number|Function|Object} [options] Raw options.
 * @returns {{ filter: Function|null, includeComments: boolean, skip: number }} Normalized options.
 */
function normalizeSingleOptions(options) {
	if (typeof options === "number") {
		return { filter: null, includeComments: false, skip: options };
	}

	if (typeof options === "function") {
		return { filter: options, includeComments: false, skip: 0 };
	}

	if (typeof options === "object" && options !== null) {
		return {
			filter: options.filter ?? null,
			includeComments: Boolean(options.includeComments),
			skip: options.skip ?? 0,
		};
	}

	return { filter: null, includeComments: false, skip: 0 };
}

/**
 * Normalizes ESLint's cursor options for multi-token queries (`count` shorthand).
 * @param {number|Function|Object} [options] Raw options.
 * @returns {{ filter: Function|null, includeComments: boolean, count: number|undefined }} Normalized options.
 */
function normalizeCountOptions(options) {
	if (typeof options === "number") {
		return { filter: null, includeComments: false, count: options };
	}

	if (typeof options === "function") {
		return { filter: options, includeComments: false, count: void 0 };
	}

	if (typeof options === "object" && options !== null) {
		return {
			filter: options.filter ?? null,
			includeComments: Boolean(options.includeComments),
			count: options.count,
		};
	}

	return { filter: null, includeComments: false, count: void 0 };
}

/**
 * Collects tokens forward within `[startOffset, endOffset)`.
 * @param {Array<Object>} list Source list.
 * @param {number} startOffset Inclusive start offset.
 * @param {number} endOffset Exclusive end offset (or Infinity).
 * @param {{ filter: Function|null, includeComments: boolean, skip?: number, count?: number }} opts Normalized options.
 * @returns {Array<Object>} Matched tokens.
 */
function sliceForward(list, startOffset, endOffset, opts) {
	const result = [];
	const skip = opts.skip ?? 0;
	const count = opts.count;
	let skipped = 0;

	for (
		let i = lowerBoundStart(list, startOffset);
		i < list.length && list[i].range[1] <= endOffset;
		i++
	) {
		const item = list[i];

		if (!opts.includeComments && isCommentToken(item)) {
			continue;
		}

		if (opts.filter && !opts.filter(item)) {
			continue;
		}

		if (skipped < skip) {
			skipped++;
			continue;
		}

		result.push(item);

		if (count !== void 0 && result.length >= count) {
			break;
		}
	}

	return result;
}

/**
 * Collects tokens backward within `[startOffset, endOffset]` in reverse order.
 * @param {Array<Object>} list Source list.
 * @param {number} startOffset Inclusive minimum offset.
 * @param {number} endOffset Inclusive maximum end offset.
 * @param {{ filter: Function|null, includeComments: boolean, skip?: number, count?: number }} opts Normalized options.
 * @returns {Array<Object>} Matched tokens (in reverse unless reversed by caller).
 */
function sliceBackward(list, startOffset, endOffset, opts) {
	const result = [];
	const skip = opts.skip ?? 0;
	const count = opts.count;
	let skipped = 0;

	for (
		let i = upperBoundEnd(list, endOffset) - 1;
		i >= 0 && list[i].range[0] >= startOffset;
		i--
	) {
		const item = list[i];

		if (!opts.includeComments && isCommentToken(item)) {
			continue;
		}

		if (opts.filter && !opts.filter(item)) {
			continue;
		}

		if (skipped < skip) {
			skipped++;
			continue;
		}

		result.push(item);

		if (count !== void 0 && result.length >= count) {
			break;
		}
	}

	return result;
}

//------------------------------------------------------------------------------
// Exports
//------------------------------------------------------------------------------

/**
 * Provides token and comment query methods over parsed AST tokens and comments.
 */
class TokenStore {
	/**
	 * Creates a new `TokenStore`.
	 * @param {Array<Object>} tokens Parsed tokens.
	 * @param {Array<Object>} comments Parsed comments.
	 */
	constructor(tokens, comments) {
		this[TOKENS] = tokens;
		this[COMMENTS] = comments;
		this[TOKENS_AND_COMMENTS] = sortedMerge(tokens, comments);
	}

	/**
	 * Gets the token list corresponding to `includeComments`.
	 * @param {boolean} includeComments Whether comments are included.
	 * @returns {Array<Object>} Token array.
	 */
	#list(includeComments) {
		return includeComments ? this[TOKENS_AND_COMMENTS] : this[TOKENS];
	}

	/**
	 * Gets the first token of a node.
	 * @param {Object} node Node to query.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getFirstToken(node, options) {
		const opts = normalizeSingleOptions(options);
		const list = this.#list(opts.includeComments);

		return (
			sliceForward(list, node.range[0], node.range[1], {
				...opts,
				count: 1,
			})[0] ?? null
		);
	}

	/**
	 * Gets the first tokens of a node.
	 * @param {Object} node Node to query.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens.
	 */
	getFirstTokens(node, options) {
		const opts = normalizeCountOptions(options);

		return sliceForward(
			this.#list(opts.includeComments),
			node.range[0],
			node.range[1],
			opts,
		);
	}

	/**
	 * Gets the last token of a node.
	 * @param {Object} node Node to query.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getLastToken(node, options) {
		const opts = normalizeSingleOptions(options);
		const list = this.#list(opts.includeComments);

		return (
			sliceBackward(list, node.range[0], node.range[1], {
				...opts,
				count: 1,
			})[0] ?? null
		);
	}

	/**
	 * Gets the last tokens of a node.
	 * @param {Object} node Node to query.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens in source order.
	 */
	getLastTokens(node, options) {
		const opts = normalizeCountOptions(options);

		return sliceBackward(
			this.#list(opts.includeComments),
			node.range[0],
			node.range[1],
			opts,
		).reverse();
	}

	/**
	 * Gets the token before a node or token.
	 * @param {Object} node Node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getTokenBefore(node, options) {
		const opts = normalizeSingleOptions(options);

		return (
			sliceBackward(this.#list(opts.includeComments), 0, node.range[0], {
				...opts,
				count: 1,
			})[0] ?? null
		);
	}

	/**
	 * Gets tokens before a node or token.
	 * @param {Object} node Node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens in source order.
	 */
	getTokensBefore(node, options) {
		const opts = normalizeCountOptions(options);

		return sliceBackward(
			this.#list(opts.includeComments),
			0,
			node.range[0],
			opts,
		).reverse();
	}

	/**
	 * Gets the token after a node or token.
	 * @param {Object} node Node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getTokenAfter(node, options) {
		const opts = normalizeSingleOptions(options);

		return (
			sliceForward(
				this.#list(opts.includeComments),
				node.range[1],
				Infinity,
				{
					...opts,
					count: 1,
				},
			)[0] ?? null
		);
	}

	/**
	 * Gets tokens after a node or token.
	 * @param {Object} node Node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens in source order.
	 */
	getTokensAfter(node, options) {
		const opts = normalizeCountOptions(options);

		return sliceForward(
			this.#list(opts.includeComments),
			node.range[1],
			Infinity,
			opts,
		);
	}

	/**
	 * Gets the first token strictly between two nodes/tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getFirstTokenBetween(left, right, options) {
		const opts = normalizeSingleOptions(options);

		return (
			sliceForward(
				this.#list(opts.includeComments),
				left.range[1],
				right.range[0],
				{
					...opts,
					count: 1,
				},
			)[0] ?? null
		);
	}

	/**
	 * Gets the first tokens strictly between two nodes/tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens.
	 */
	getFirstTokensBetween(left, right, options) {
		const opts = normalizeCountOptions(options);

		return sliceForward(
			this.#list(opts.includeComments),
			left.range[1],
			right.range[0],
			opts,
		);
	}

	/**
	 * Gets the last token strictly between two nodes/tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Object|null} The matched token or `null`.
	 */
	getLastTokenBetween(left, right, options) {
		const opts = normalizeSingleOptions(options);

		return (
			sliceBackward(
				this.#list(opts.includeComments),
				left.range[1],
				right.range[0],
				{
					...opts,
					count: 1,
				},
			)[0] ?? null
		);
	}

	/**
	 * Gets the last tokens strictly between two nodes/tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @param {number|Function|Object} [options] Options.
	 * @returns {Array<Object>} Matched tokens in source order.
	 */
	getLastTokensBetween(left, right, options) {
		const opts = normalizeCountOptions(options);

		return sliceBackward(
			this.#list(opts.includeComments),
			left.range[1],
			right.range[0],
			opts,
		).reverse();
	}

	/**
	 * Gets all tokens strictly between two nodes/tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @param {number|Function|Object} [options] Options or padding.
	 * @returns {Array<Object>} Matched tokens.
	 */
	getTokensBetween(left, right, options) {
		if (typeof options === "number") {
			return [
				...this.getTokensBefore(left, options),
				...sliceForward(
					this[TOKENS],
					left.range[1],
					right.range[0],
					normalizeCountOptions(),
				),
				...this.getTokensAfter(right, options),
			];
		}

		const opts = normalizeCountOptions(options);

		return sliceForward(
			this.#list(opts.includeComments),
			left.range[1],
			right.range[0],
			opts,
		);
	}

	/**
	 * Gets tokens inside a node, optionally padded before and after.
	 * @param {Object} node AST node.
	 * @param {number|Function|Object} [beforeCount] Before count or options.
	 * @param {number} [afterCount] After count.
	 * @returns {Array<Object>} Matched tokens.
	 */
	getTokens(node, beforeCount, afterCount) {
		if (typeof beforeCount === "number" || typeof afterCount === "number") {
			return [
				...(beforeCount ? this.getTokensBefore(node, beforeCount) : []),
				...sliceForward(
					this[TOKENS],
					node.range[0],
					node.range[1],
					normalizeCountOptions(),
				),
				...(afterCount ? this.getTokensAfter(node, afterCount) : []),
			];
		}

		const opts = normalizeCountOptions(beforeCount);

		return sliceForward(
			this.#list(opts.includeComments),
			node.range[0],
			node.range[1],
			opts,
		);
	}

	/**
	 * Gets a token starting at the specified range index.
	 * @param {number} offset Start range offset.
	 * @param {Object} [options] Options.
	 * @param {boolean} [options.includeComments=false] Whether to include comments.
	 * @returns {Object|null} The matching token or `null`.
	 */
	getTokenByRangeStart(offset, { includeComments = false } = {}) {
		const list = this.#list(includeComments);
		const index = lowerBoundStart(list, offset);
		const candidate = list[index];

		return candidate && candidate.range[0] === offset ? candidate : null;
	}

	/**
	 * Gets comment tokens immediately preceding `nodeOrToken`.
	 * @param {Object} nodeOrToken AST node or token.
	 * @returns {Array<Object>} Preceding comments.
	 */
	getCommentsBefore(nodeOrToken) {
		const prevToken = this.getTokenBefore(nodeOrToken);
		const start = prevToken ? prevToken.range[1] : 0;

		return sliceForward(this[COMMENTS], start, nodeOrToken.range[0], {
			filter: null,
			includeComments: true,
		});
	}

	/**
	 * Gets comment tokens immediately following `nodeOrToken`.
	 * @param {Object} nodeOrToken AST node or token.
	 * @returns {Array<Object>} Trailing comments.
	 */
	getCommentsAfter(nodeOrToken) {
		const nextToken = this.getTokenAfter(nodeOrToken);
		const end = nextToken ? nextToken.range[0] : Infinity;

		return sliceForward(this[COMMENTS], nodeOrToken.range[1], end, {
			filter: null,
			includeComments: true,
		});
	}

	/**
	 * Gets comment tokens inside `node`.
	 * @param {Object} node AST node.
	 * @returns {Array<Object>} Inside comments.
	 */
	getCommentsInside(node) {
		return sliceForward(this[COMMENTS], node.range[0], node.range[1], {
			filter: null,
			includeComments: true,
		});
	}

	/**
	 * Checks whether any comments exist strictly between two nodes or tokens.
	 * @param {Object} left Left node or token.
	 * @param {Object} right Right node or token.
	 * @returns {boolean} `true` if comments exist between them.
	 */
	commentsExistBetween(left, right) {
		return (
			sliceForward(this[COMMENTS], left.range[1], right.range[0], {
				filter: null,
				includeComments: true,
				count: 1,
			}).length > 0
		);
	}
}

module.exports = { TokenStore };
