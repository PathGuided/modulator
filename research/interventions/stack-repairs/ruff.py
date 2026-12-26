"""Check the literal release metadata and imports without ever loading the package."""
import ast
import json
import sys
import tomllib


def require(condition):
    if not condition:
        raise ValueError()


def surface(source):
    require(isinstance(source, str) and len(source) <= 16384)
    bindings = {}
    index = None
    for stmt in ast.parse(source).body:
        if isinstance(stmt, ast.ImportFrom):
            require(stmt.level == 1 and stmt.module)
            for member in stmt.names:
                key = member.asname or member.name
                require(key not in bindings)
                bindings[key] = stmt.module + "." + member.name
        else:
            require(isinstance(stmt, ast.Assign) and index is None)
            key, = stmt.targets
            require(isinstance(key, ast.Name) and key.id == "__all__")
            require(isinstance(stmt.value, (ast.List, ast.Tuple)))
            index = []
            for node in stmt.value.elts:
                require(isinstance(node, ast.Constant) and isinstance(node.value, str))
                index.append(node.value)
    require(index is not None)
    return bindings, sorted(index)


def grade(data):
    checks = {"metadata": False, "imports": False, "index": False}
    invalid = (SyntaxError, TypeError, ValueError, RecursionError, OverflowError)
    try:
        checks["metadata"] = tomllib.loads(data.get("project")) == tomllib.loads(data["expected"])
    except invalid:
        pass
    try:
        bindings, index = surface(data.get("source"))
        checks["imports"] = bindings == data["bindings"]
        checks["index"] = index == sorted(data["index"])
    except invalid:
        pass
    return checks


print(json.dumps(grade(json.load(sys.stdin))))
