/**
 * @fileoverview Minimal visitor-keys AST traverser for `@eslint/jsnext`.
 * @author ESLint
 */
"use strict";

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

/**
 * Checks whether a value is an AST node object.
 * @param {any} value Value to inspect.
 * @returns {boolean} `true` if `value` is a non-null object with a string `type`.
 */
function isNode(value) {
	return (
		value !== null &&
		typeof value === "object" &&
		typeof value.type === "string"
	);
}

/**
 * Estimates visitor keys for an unknown node type.
 * @param {Object} node AST node.
 * @returns {string[]} Property keys excluding `parent`.
 */
function fallbackKeys(node) {
	return Object.keys(node).filter(key => key !== "parent");
}

/**
 * Recursively traverses an AST node and its descendants.
 * @param {Object} node Current AST node.
 * @param {Object|null} parent Parent AST node.
 * @param {Record<string, readonly string[]>} visitorKeys Visitor keys map.
 * @param {(node: Object, parent: Object|null) => void} enter Enter callback.
 * @param {(node: Object, parent: Object|null) => void} leave Leave callback.
 * @returns {void}
 */
function visit(node, parent, visitorKeys, enter, leave) {
	if (!isNode(node)) {
		return;
	}

	enter(node, parent);

	const keys = visitorKeys[node.type] ?? fallbackKeys(node);

	for (let i = 0; i < keys.length; i++) {
		const child = node[keys[i]];

		if (Array.isArray(child)) {
			for (let j = 0; j < child.length; j++) {
				if (isNode(child[j])) {
					visit(child[j], node, visitorKeys, enter, leave);
				}
			}
		} else if (isNode(child)) {
			visit(child, node, visitorKeys, enter, leave);
		}
	}

	leave(node, parent);
}

//------------------------------------------------------------------------------
// Public Interface
//------------------------------------------------------------------------------

/**
 * Traverses an AST depth-first using the supplied visitor keys.
 * @param {Object} root Root AST node.
 * @param {Object} options Traversal options.
 * @param {Record<string, readonly string[]>} options.visitorKeys Visitor keys map.
 * @param {(node: Object, parent: Object|null) => void} options.enter Enter hook.
 * @param {(node: Object, parent: Object|null) => void} options.leave Leave hook.
 * @returns {void}
 */
function traverse(root, { visitorKeys, enter, leave }) {
	visit(root, null, visitorKeys, enter, leave);
}

module.exports = { traverse };
