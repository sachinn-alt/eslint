/**
 * @fileoverview A rule to disallow using `this`/`super` before `super()`.
 * @author Toru Nagashima
 */

"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const astUtils = require("./utils/ast-utils");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

/**
 * Checks whether or not a given node is a constructor.
 * @param {ASTNode} node A node to check. This node type is one of
 *   `Program`, `FunctionDeclaration`, `FunctionExpression`, and
 *   `ArrowFunctionExpression`.
 * @returns {boolean} `true` if the node is a constructor.
 */
function isConstructorFunction(node) {
	return (
		node.type === "FunctionExpression" &&
		node.parent.type === "MethodDefinition" &&
		node.parent.kind === "constructor"
	);
}

//------------------------------------------------------------------------------
// Rule Definition
//------------------------------------------------------------------------------

/** @type {import('../types').Rule.RuleModule} */
module.exports = {
	meta: {
		type: "problem",

		docs: {
			description:
				"Disallow `this`/`super` before calling `super()` in constructors",
			recommended: true,
			url: "https://eslint.org/docs/latest/rules/no-this-before-super",
		},

		schema: [],

		messages: {
			noBeforeSuper: "'{{kind}}' is not allowed before 'super()'.",
		},
	},

	create(context) {
		const sourceCode = context.sourceCode;
		let funcInfo = null;

		/**
		 * Pushes a new execution unit onto the stack.
		 * @param {ASTNode} node The entered unit node.
		 * @returns {void}
		 */
		function enterUnit(node) {
			if (isConstructorFunction(node)) {
				const classNode = node.parent.parent.parent;

				funcInfo = {
					upper: funcInfo,
					isDerivedConstructor: Boolean(
						classNode.superClass &&
						!astUtils.isNullOrUndefined(classNode.superClass),
					),
					hasCandidate: false,
					ops: [],
				};
			} else {
				funcInfo = {
					upper: funcInfo,
					isDerivedConstructor: false,
					hasCandidate: false,
					ops: [],
				};
			}
		}

		/**
		 * Pops the top execution unit and analyzes it when needed.
		 * @param {ASTNode} node The exited unit node.
		 * @returns {void}
		 */
		function exitUnit(node) {
			const current = funcInfo;

			funcInfo = funcInfo.upper;

			if (!(current.isDerivedConstructor && current.hasCandidate)) {
				return;
			}

			const cfg = sourceCode.getControlFlowGraph(node);
			const reachableBlocks = cfg.blocks.filter(block => block.reachable);
			const blockOps = new Map();
			const hasSuperCall = new Set();

			for (const op of current.ops) {
				const blocks =
					op.kind === "superCall"
						? cfg.getExitBlocks(op.node)
						: cfg.getBlocks(op.node);

				for (const block of blocks) {
					if (!block.reachable) {
						continue;
					}

					let list = blockOps.get(block);

					if (!list) {
						list = [];
						blockOps.set(block, list);
					}
					list.push(op);

					if (op.kind === "superCall") {
						hasSuperCall.add(block);
					}
				}
			}

			const inCalled = new Map();

			for (const block of reachableBlocks) {
				inCalled.set(
					block,
					block !== cfg.initialBlock && block.prevBlocks.length > 0,
				);
			}

			let changed = true;

			while (changed) {
				changed = false;

				for (const block of reachableBlocks) {
					if (block === cfg.initialBlock) {
						continue;
					}

					const nextIn =
						block.prevBlocks.length > 0 &&
						block.prevBlocks.every(
							prev =>
								inCalled.get(prev) || hasSuperCall.has(prev),
						);

					if (nextIn !== inCalled.get(block)) {
						inCalled.set(block, nextIn);
						changed = true;
					}
				}
			}

			const reported = new Set();

			for (const block of reachableBlocks) {
				const ops = blockOps.get(block);

				if (!ops) {
					continue;
				}

				let superCalled = inCalled.get(block);

				for (const op of ops) {
					if (op.kind === "superCall") {
						superCalled = true;
					} else if (!superCalled && !reported.has(op.node)) {
						reported.add(op.node);
						context.report({
							messageId: "noBeforeSuper",
							node: op.node,
							data: {
								kind:
									op.node.type === "Super" ? "super" : "this",
							},
						});
					}
				}
			}
		}

		return {
			...astUtils.createControlFlowUnitListeners(enterUnit, exitUnit),

			/**
			 * Records `this` usages inside derived constructors.
			 * @param {ASTNode} node A target node.
			 * @returns {void}
			 */
			ThisExpression(node) {
				if (funcInfo.isDerivedConstructor) {
					funcInfo.hasCandidate = true;
					funcInfo.ops.push({ kind: "use", node });
				}
			},

			/**
			 * Records non-callee `super` usages inside derived constructors.
			 * @param {ASTNode} node A target node.
			 * @returns {void}
			 */
			Super(node) {
				if (funcInfo.isDerivedConstructor && !astUtils.isCallee(node)) {
					funcInfo.hasCandidate = true;
					funcInfo.ops.push({ kind: "use", node });
				}
			},

			/**
			 * Records `super()` calls inside derived constructors.
			 * @param {ASTNode} node A target node.
			 * @returns {void}
			 */
			"CallExpression:exit"(node) {
				if (
					funcInfo.isDerivedConstructor &&
					node.callee.type === "Super"
				) {
					funcInfo.ops.push({ kind: "superCall", node });
				}
			},
		};
	},
};
