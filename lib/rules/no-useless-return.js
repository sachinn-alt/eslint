/**
 * @fileoverview Disallow redundant return statements
 * @author Teddy Katz
 */
"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const astUtils = require("./utils/ast-utils"),
	FixTracker = require("./utils/fix-tracker");

//------------------------------------------------------------------------------
// Helpers
//------------------------------------------------------------------------------

/**
 * Removes the given element from the array.
 * @param {Array} array The source array to remove.
 * @param {any} element The target item to remove.
 * @returns {void}
 */
function remove(array, element) {
	const index = array.indexOf(element);

	if (index !== -1) {
		array.splice(index, 1);
	}
}

/**
 * Checks whether it can remove the given return statement or not.
 * @param {ASTNode} node The return statement node to check.
 * @returns {boolean} `true` if the node is removable.
 */
function isRemovable(node) {
	return astUtils.STATEMENT_LIST_PARENTS.has(node.parent.type);
}

/**
 * Checks whether the given return statement is in a `finally` block or not.
 * @param {ASTNode} node The return statement node to check.
 * @returns {boolean} `true` if the node is in a `finally` block.
 */
function isInFinally(node) {
	for (
		let currentNode = node;
		currentNode && currentNode.parent && !astUtils.isFunction(currentNode);
		currentNode = currentNode.parent
	) {
		if (
			currentNode.parent.type === "TryStatement" &&
			currentNode.parent.finalizer === currentNode
		) {
			return true;
		}
	}

	return false;
}

//------------------------------------------------------------------------------
// Rule Definition
//------------------------------------------------------------------------------

/** @type {import('../types').Rule.RuleModule} */
module.exports = {
	meta: {
		type: "suggestion",

		docs: {
			description: "Disallow redundant return statements",
			recommended: false,
			url: "https://eslint.org/docs/latest/rules/no-useless-return",
		},

		fixable: "code",
		schema: [],

		messages: {
			unnecessaryReturn: "Unnecessary return statement.",
		},
	},

	create(context) {
		const sourceCode = context.sourceCode;
		let scopeInfo = null;

		/**
		 * Pushes a new function tracking state onto the stack.
		 * @returns {void}
		 */
		function enterFunction() {
			scopeInfo = {
				upper: scopeInfo,
				hasCandidateReturn: false,
				events: [],
			};
		}

		/**
		 * Pops the active function state and checks useless return statements via `getControlFlowGraph()`.
		 * @param {ASTNode} functionNode Function AST node.
		 * @returns {void}
		 */
		function exitFunction(functionNode) {
			const current = scopeInfo;

			scopeInfo = scopeInfo.upper;

			if (!current.hasCandidateReturn) {
				return;
			}

			const cfg = sourceCode.getControlFlowGraph(functionNode);
			const blockInfoMap = new WeakMap();
			const uselessReturns = [];
			const traversedTryBlockStatements = [];

			/**
			 * Returns (and initializes on demand) state for a reachable control flow block.
			 * @param {Object} block Reachable control flow block.
			 * @param {Set<Object>} [initializingBlocks] Cycle guard set.
			 * @returns {Object} Block state `{ uselessReturns, returned }`.
			 */
			function getOrInitBlockInfo(block, initializingBlocks = new Set()) {
				let info = blockInfoMap.get(block);

				if (info) {
					return info;
				}

				if (initializingBlocks.has(block)) {
					return { uselessReturns: [], returned: false };
				}

				initializingBlocks.add(block);

				const collected = [];
				const traversedUnreachable = new WeakSet();
				const queue = [...block.allPrevBlocks];

				while (queue.length > 0) {
					const prev = queue.shift();

					if (!prev.reachable) {
						if (!traversedUnreachable.has(prev)) {
							traversedUnreachable.add(prev);
							for (const earlier of prev.allPrevBlocks) {
								if (
									!earlier.reachable ||
									getOrInitBlockInfo(
										earlier,
										initializingBlocks,
									).returned
								) {
									queue.push(earlier);
								}
							}
						}
						continue;
					}

					collected.push(
						...getOrInitBlockInfo(prev, initializingBlocks)
							.uselessReturns,
					);
				}

				info = {
					uselessReturns: [...new Set(collected)],
					returned: false,
				};
				blockInfoMap.set(block, info);
				return info;
			}

			/**
			 * Checks whether the given block is terminated by a candidate return statement.
			 * @param {Object} block Control flow block.
			 * @returns {boolean} `true` if terminated by a return or unreachable bypass.
			 */
			function isReturned(block) {
				if (!block.reachable) {
					return true;
				}

				return getOrInitBlockInfo(block).returned;
			}

			/**
			 * Removes return statements on a block from `uselessReturns` when followed by execution.
			 * @param {Object} block Control flow block.
			 * @param {Set<Object>} usedUnreachableBlocks Cycle guard for unreachable bypass blocks.
			 * @returns {void}
			 */
			function markReturnStatementsOnBlockAsUsed(
				block,
				usedUnreachableBlocks,
			) {
				if (!block.reachable) {
					usedUnreachableBlocks.add(block);
					block.allPrevBlocks
						.filter(isReturned)
						.filter(
							prevBlock => !usedUnreachableBlocks.has(prevBlock),
						)
						.forEach(prevBlock =>
							markReturnStatementsOnBlockAsUsed(
								prevBlock,
								usedUnreachableBlocks,
							),
						);
					return;
				}

				const info = getOrInitBlockInfo(block);

				info.uselessReturns = info.uselessReturns.filter(node => {
					if (traversedTryBlockStatements.length > 0) {
						const returnInitialRange = node.range[0];
						const returnFinalRange = node.range[1];

						const areBlocksInRange =
							traversedTryBlockStatements.some(
								tryBlockStatement => {
									const blockInitialRange =
										tryBlockStatement.range[0];
									const blockFinalRange =
										tryBlockStatement.range[1];

									return (
										returnInitialRange >=
											blockInitialRange &&
										returnFinalRange <= blockFinalRange
									);
								},
							);

						if (areBlocksInRange) {
							return true;
						}
					}

					remove(uselessReturns, node);
					return false;
				});
			}

			/**
			 * Marks return statements active on all current blocks entering `node` as used.
			 * @param {ASTNode} node Current statement AST node.
			 * @returns {void}
			 */
			function markReturnStatementsAsUsedForNode(node) {
				for (const block of cfg.getBlocks(node)) {
					markReturnStatementsOnBlockAsUsed(block, new Set());
				}
			}

			for (const event of current.events) {
				switch (event.kind) {
					case "enterTryBlock":
						traversedTryBlockStatements.push(event.node);
						break;

					case "exitTryStatement":
						traversedTryBlockStatements.pop();
						break;

					case "statement":
						markReturnStatementsAsUsedForNode(event.node);
						break;

					case "return": {
						const { node } = event;

						if (node.argument) {
							markReturnStatementsAsUsedForNode(node);
						}
						if (
							node.argument ||
							astUtils.isInLoop(node) ||
							isInFinally(node) ||
							// Ignore `return` statements in unreachable places (https://github.com/eslint/eslint/issues/11647).
							!sourceCode.isReachable(node)
						) {
							break;
						}

						for (const block of cfg.getBlocks(node)) {
							if (block.reachable) {
								const info = getOrInitBlockInfo(block);

								info.uselessReturns.push(node);
								info.returned = true;
							}
						}
						uselessReturns.push(node);
						break;
					}

					// no default
				}
			}

			for (const node of uselessReturns) {
				context.report({
					node,
					loc: node.loc,
					messageId: "unnecessaryReturn",
					fix(fixer) {
						if (
							isRemovable(node) &&
							!sourceCode.getCommentsInside(node).length
						) {
							/*
							 * Extend the replacement range to include the
							 * entire function to avoid conflicting with
							 * no-else-return.
							 * https://github.com/eslint/eslint/issues/8026
							 */
							return new FixTracker(fixer, sourceCode)
								.retainEnclosingFunction(node)
								.remove(node);
						}
						return null;
					},
				});
			}
		}

		/**
		 * Records a statement event inside the enclosing function when present.
		 * @param {ASTNode} node Statement node.
		 * @returns {void}
		 */
		function recordStatement(node) {
			if (scopeInfo) {
				scopeInfo.events.push({ kind: "statement", node });
			}
		}

		//----------------------------------------------------------------------
		// Public
		//----------------------------------------------------------------------

		return {
			...astUtils.createControlFlowUnitListeners(
				enterFunction,
				exitFunction,
			),

			// Adds ReturnStatement node to check whether it's useless or not.
			ReturnStatement(node) {
				scopeInfo.events.push({ kind: "return", node });

				if (
					!node.argument &&
					!astUtils.isInLoop(node) &&
					!isInFinally(node)
				) {
					scopeInfo.hasCandidateReturn = true;
				}
			},

			"TryStatement > BlockStatement.block:exit"(node) {
				if (scopeInfo) {
					scopeInfo.events.push({ kind: "enterTryBlock", node });
				}
			},

			"TryStatement:exit"() {
				if (scopeInfo) {
					scopeInfo.events.push({ kind: "exitTryStatement" });
				}
			},

			/*
			 * Registers for all statement nodes except FunctionDeclaration, BlockStatement, BreakStatement.
			 * Removes return statements of the current segments from the useless return statement list.
			 */
			ClassDeclaration: recordStatement,
			ContinueStatement: recordStatement,
			DebuggerStatement: recordStatement,
			DoWhileStatement: recordStatement,
			EmptyStatement: recordStatement,
			ExpressionStatement: recordStatement,
			ForInStatement: recordStatement,
			ForOfStatement: recordStatement,
			ForStatement: recordStatement,
			IfStatement: recordStatement,
			ImportDeclaration: recordStatement,
			LabeledStatement: recordStatement,
			SwitchStatement: recordStatement,
			ThrowStatement: recordStatement,
			TryStatement: recordStatement,
			VariableDeclaration: recordStatement,
			WhileStatement: recordStatement,
			WithStatement: recordStatement,
			ExportNamedDeclaration: recordStatement,
			ExportDefaultDeclaration: recordStatement,
			ExportAllDeclaration: recordStatement,
		};
	},
};
