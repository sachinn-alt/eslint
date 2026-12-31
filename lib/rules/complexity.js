/**
 * @fileoverview Counts the cyclomatic complexity of each function of the script. See https://en.wikipedia.org/wiki/Cyclomatic_complexity.
 * Counts the number of if, conditional, for, while, try, switch/case,
 * @author Patrick Brosset
 */

"use strict";

//------------------------------------------------------------------------------
// Requirements
//------------------------------------------------------------------------------

const astUtils = require("./utils/ast-utils");
const { upperCaseFirst } = require("../shared/string-utils");

//------------------------------------------------------------------------------
// Rule Definition
//------------------------------------------------------------------------------

const THRESHOLD_DEFAULT = 20;

/** @type {import('../types').Rule.RuleModule} */
module.exports = {
	meta: {
		type: "suggestion",

		defaultOptions: [THRESHOLD_DEFAULT],

		docs: {
			description:
				"Enforce a maximum cyclomatic complexity allowed in a program",
			recommended: false,
			url: "https://eslint.org/docs/latest/rules/complexity",
		},

		schema: [
			{
				oneOf: [
					{
						type: "integer",
						minimum: 0,
					},
					{
						type: "object",
						properties: {
							maximum: {
								type: "integer",
								minimum: 0,
							},
							max: {
								type: "integer",
								minimum: 0,
							},
							variant: {
								enum: ["classic", "modified"],
							},
						},
						additionalProperties: false,
					},
				],
			},
		],

		messages: {
			complex:
				"{{name}} has a complexity of {{complexity}}. Maximum allowed is {{max}}.",
		},
	},

	create(context) {
		const sourceCode = context.sourceCode;
		const option = context.options[0];
		let threshold = THRESHOLD_DEFAULT;
		let VARIANT = "classic";

		if (typeof option === "object") {
			if (
				Object.hasOwn(option, "maximum") ||
				Object.hasOwn(option, "max")
			) {
				threshold = option.maximum || option.max;
			}

			if (Object.hasOwn(option, "variant")) {
				VARIANT = option.variant;
			}
		} else if (typeof option === "number") {
			threshold = option;
		}

		const IS_MODIFIED_COMPLEXITY = VARIANT === "modified";

		//--------------------------------------------------------------------------
		// Helpers
		//--------------------------------------------------------------------------

		// Using a stack to store complexity per code path
		const complexities = [];

		/**
		 * Increase the complexity of the code path in context
		 * @returns {void}
		 * @private
		 */
		function increaseComplexity() {
			complexities[complexities.length - 1]++;
		}

		/**
		 * Starts tracking complexity for an execution unit.
		 * @returns {void}
		 * @private
		 */
		function startExecutionUnit() {
			// The initial complexity is 1, representing one execution path in the unit
			complexities.push(1);
		}

		/**
		 * Finishes tracking complexity for an execution unit and reports if it exceeds the threshold.
		 * @param {"function"|"class-field-initializer"|"class-static-block"} origin The execution unit kind.
		 * @param {ASTNode} node The node representing the execution unit.
		 * @returns {void}
		 * @private
		 */
		function endExecutionUnit(origin, node) {
			const complexity = complexities.pop();

			if (complexity > threshold) {
				let name;
				let loc = node.loc;

				if (origin === "class-field-initializer") {
					name = "class field initializer";
				} else if (origin === "class-static-block") {
					name = "class static block";
					loc = sourceCode.getFirstToken(node).loc;
				} else {
					name = astUtils.getFunctionNameWithKind(node);
					loc = astUtils.getFunctionHeadLoc(node, sourceCode);
				}

				context.report({
					node,
					loc,
					messageId: "complex",
					data: {
						name: upperCaseFirst(name),
						complexity,
						max: threshold,
					},
				});
			}
		}

		//--------------------------------------------------------------------------
		// Public API
		//--------------------------------------------------------------------------

		return {
			Program: startExecutionUnit,
			"Program:exit"() {
				complexities.pop();
			},

			FunctionDeclaration: startExecutionUnit,
			"FunctionDeclaration:exit"(node) {
				endExecutionUnit("function", node);
			},
			FunctionExpression: startExecutionUnit,
			"FunctionExpression:exit"(node) {
				endExecutionUnit("function", node);
			},
			ArrowFunctionExpression: startExecutionUnit,
			"ArrowFunctionExpression:exit"(node) {
				endExecutionUnit("function", node);
			},

			StaticBlock: startExecutionUnit,
			"StaticBlock:exit"(node) {
				endExecutionUnit("class-static-block", node);
			},

			"PropertyDefinition[value!=null] > *.key:exit": startExecutionUnit,
			"PropertyDefinition[value!=null]:exit"(node) {
				endExecutionUnit("class-field-initializer", node.value);
			},

			// Each branching in the code adds 1 to the complexity
			CatchClause: increaseComplexity,
			ConditionalExpression: increaseComplexity,
			LogicalExpression: increaseComplexity,
			ForStatement: increaseComplexity,
			ForInStatement: increaseComplexity,
			ForOfStatement: increaseComplexity,
			IfStatement: increaseComplexity,
			WhileStatement: increaseComplexity,
			DoWhileStatement: increaseComplexity,
			AssignmentPattern: increaseComplexity,

			// Avoid `default`
			"SwitchCase[test]": () =>
				IS_MODIFIED_COMPLEXITY || increaseComplexity(),
			SwitchStatement: () =>
				IS_MODIFIED_COMPLEXITY && increaseComplexity(),

			// Logical assignment operators have short-circuiting behavior
			AssignmentExpression(node) {
				if (astUtils.isLogicalAssignmentOperator(node.operator)) {
					increaseComplexity();
				}
			},

			MemberExpression(node) {
				if (node.optional === true) {
					increaseComplexity();
				}
			},

			CallExpression(node) {
				if (node.optional === true) {
					increaseComplexity();
				}
			},
		};
	},
};
