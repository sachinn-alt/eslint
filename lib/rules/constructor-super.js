/**
 * @fileoverview A rule to verify `super()` callings in constructor.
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

/**
 * Checks whether a given node can be a constructor or not.
 * @param {ASTNode} node A node to check.
 * @returns {boolean} `true` if the node can be a constructor.
 */
function isPossibleConstructor(node) {
	if (!node) {
		return false;
	}

	switch (node.type) {
		case "ClassExpression":
		case "FunctionExpression":
		case "ThisExpression":
		case "MemberExpression":
		case "CallExpression":
		case "NewExpression":
		case "ChainExpression":
		case "YieldExpression":
		case "TaggedTemplateExpression":
		case "MetaProperty":
			return true;

		case "AwaitExpression":
			return isPossibleConstructor(node.argument);

		case "Identifier":
			return node.name !== "undefined";

		case "AssignmentExpression":
			if (["=", "&&="].includes(node.operator)) {
				return isPossibleConstructor(node.right);
			}

			if (["||=", "??="].includes(node.operator)) {
				return (
					isPossibleConstructor(node.left) ||
					isPossibleConstructor(node.right)
				);
			}

			/**
			 * All other assignment operators are mathematical assignment operators (arithmetic or bitwise).
			 * An assignment expression with a mathematical operator can either evaluate to a primitive value,
			 * or throw, depending on the operands. Thus, it cannot evaluate to a constructor function.
			 */
			return false;

		case "LogicalExpression":
			/*
			 * If the && operator short-circuits, the left side was falsy and therefore not a constructor, and if
			 * it doesn't short-circuit, it takes the value from the right side, so the right side must always be a
			 * possible constructor. A future improvement could verify that the left side could be truthy by
			 * excluding falsy literals.
			 */
			if (node.operator === "&&") {
				return isPossibleConstructor(node.right);
			}

			return (
				isPossibleConstructor(node.left) ||
				isPossibleConstructor(node.right)
			);

		case "ConditionalExpression":
			return (
				isPossibleConstructor(node.alternate) ||
				isPossibleConstructor(node.consequent)
			);

		case "SequenceExpression": {
			const lastExpression = node.expressions.at(-1);

			return isPossibleConstructor(lastExpression);
		}

		default:
			return false;
	}
}

//------------------------------------------------------------------------------
// Rule Definition
//------------------------------------------------------------------------------

/** @type {import('../types').Rule.RuleModule} */
module.exports = {
	meta: {
		type: "problem",

		docs: {
			description: "Require `super()` calls in constructors",
			recommended: true,
			url: "https://eslint.org/docs/latest/rules/constructor-super",
		},

		schema: [],

		messages: {
			missingSome: "Lacked a call of 'super()' in some code paths.",
			missingAll: "Expected to call 'super()'.",

			duplicate: "Unexpected duplicate 'super()'.",
			badSuper:
				"Unexpected 'super()' because 'super' is not a constructor.",
		},
	},

	create(context) {
		const sourceCode = context.sourceCode;
		let funcInfo = null;

		/**
		 * Pushes an execution unit frame onto the stack.
		 * @param {ASTNode} node Execution-unit root AST node.
		 * @returns {void}
		 */
		function enterUnit(node) {
			if (isConstructorFunction(node)) {
				const classNode = node.parent.parent.parent;
				const superClass = classNode.superClass;

				funcInfo = {
					upper: funcInfo,
					isDerivedConstructor: Boolean(superClass),
					superIsConstructor: isPossibleConstructor(superClass),
					ops: [],
				};
			} else {
				funcInfo = {
					upper: funcInfo,
					isDerivedConstructor: false,
					superIsConstructor: false,
					ops: [],
				};
			}
		}

		/**
		 * Pops the active execution unit and validates `super()` usage on derived constructors.
		 * @param {ASTNode} node Exited execution-unit root AST node.
		 * @returns {void}
		 */
		function exitUnit(node) {
			const current = funcInfo;

			funcInfo = funcInfo.upper;

			if (!current.isDerivedConstructor) {
				return;
			}

			const cfg = sourceCode.getControlFlowGraph(node);
			const reachableBlocks = cfg.blocks.filter(block => block.reachable);
			const blockOps = new Map();
			const hasSuperInBlock = new Set();
			const hasSatisfiedInBlock = new Set();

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

					hasSatisfiedInBlock.add(block);
					if (op.kind === "superCall") {
						hasSuperInBlock.add(block);
					}
				}
			}

			const inCalledSome = new Map();
			const inSatisfiedSome = new Map();
			const inSatisfiedEvery = new Map();

			for (const block of reachableBlocks) {
				inCalledSome.set(block, false);
				inSatisfiedSome.set(block, false);
				inSatisfiedEvery.set(
					block,
					block !== cfg.initialBlock && block.prevBlocks.length > 0,
				);
			}

			let changed = true;

			while (changed) {
				changed = false;

				for (const block of reachableBlocks) {
					const nextCalledSome = block.prevBlocks.some(
						prev =>
							inCalledSome.get(prev) || hasSuperInBlock.has(prev),
					);
					const nextSatisfiedSome = block.prevBlocks.some(
						prev =>
							inSatisfiedSome.get(prev) ||
							hasSatisfiedInBlock.has(prev),
					);
					const nextSatisfiedEvery =
						block !== cfg.initialBlock &&
						block.prevBlocks.length > 0 &&
						block.prevBlocks.every(
							prev =>
								inSatisfiedEvery.get(prev) ||
								hasSatisfiedInBlock.has(prev),
						);

					if (nextCalledSome !== inCalledSome.get(block)) {
						inCalledSome.set(block, nextCalledSome);
						changed = true;
					}
					if (nextSatisfiedSome !== inSatisfiedSome.get(block)) {
						inSatisfiedSome.set(block, nextSatisfiedSome);
						changed = true;
					}
					if (nextSatisfiedEvery !== inSatisfiedEvery.get(block)) {
						inSatisfiedEvery.set(block, nextSatisfiedEvery);
						changed = true;
					}
				}
			}

			const reportedNodes = new Set();

			for (const block of reachableBlocks) {
				const ops = blockOps.get(block);

				if (!ops) {
					continue;
				}

				let calledInPath = inCalledSome.get(block);

				for (const op of ops) {
					if (op.kind !== "superCall" || reportedNodes.has(op.node)) {
						continue;
					}

					if (!current.superIsConstructor) {
						reportedNodes.add(op.node);
						context.report({
							messageId: "badSuper",
							node: op.node,
						});
					} else if (calledInPath) {
						reportedNodes.add(op.node);
						context.report({
							messageId: "duplicate",
							node: op.node,
						});
					}

					calledInPath = true;
				}
			}

			const satisfiedInEveryPaths = cfg.returnedBlocks.every(
				block =>
					block.reachable &&
					(inSatisfiedEvery.get(block) ||
						hasSatisfiedInBlock.has(block)),
			);
			const satisfiedInSomePaths = cfg.returnedBlocks.some(
				block =>
					block.reachable &&
					(inSatisfiedSome.get(block) ||
						hasSatisfiedInBlock.has(block)),
			);

			if (!satisfiedInEveryPaths) {
				context.report({
					messageId: satisfiedInSomePaths
						? "missingSome"
						: "missingAll",
					node: node.parent,
				});
			}
		}

		return {
			...astUtils.createControlFlowUnitListeners(enterUnit, exitUnit),

			/**
			 * Records `super()` calls inside derived constructors.
			 * @param {ASTNode} node A CallExpression node to check.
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

			/**
			 * Records return statements with an argument inside derived constructors.
			 * @param {ASTNode} node A ReturnStatement node to check.
			 * @returns {void}
			 */
			ReturnStatement(node) {
				if (funcInfo.isDerivedConstructor && node.argument) {
					funcInfo.ops.push({ kind: "returnValue", node });
				}
			},
		};
	},
};
