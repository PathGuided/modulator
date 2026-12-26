"""Interpret the study's literal field operations. Never import or run a submission."""
import ast
import json
import sys


def require(condition):
    if not condition:
        raise ValueError()


def same(node, template):
    return ast.dump(node) == ast.dump(ast.parse(template).body[0])


def body(source, imports, name, base):
    require(isinstance(source, str) and len(source) <= 16384)
    header, cls = ast.parse(source).body
    require(same(header, imports) and isinstance(cls, ast.ClassDef) and cls.name == name)
    require(not cls.keywords and not cls.decorator_list and not getattr(cls, "type_params", ()))
    parent, = cls.bases
    require(ast.dump(parent) == ast.dump(ast.parse(base, mode="eval").body))
    entries = {}
    for stmt in cls.body:
        require(isinstance(stmt, ast.Assign))
        key, = stmt.targets
        require(isinstance(key, ast.Name) and key.id not in entries)
        entries[key.id] = stmt.value
    return entries


def arguments(call, names):
    require(len(call.args) <= len(names))
    args = dict(zip(names, call.args))
    for item in call.keywords:
        require(item.arg in names and item.arg not in args)
        args[item.arg] = item.value
    return args


def method(call, namespace):
    require(isinstance(call, ast.Call) and isinstance(call.func, ast.Attribute))
    require(isinstance(call.func.value, ast.Name) and call.func.value.id == namespace)
    return call.func.attr


def literal(node, kind):
    require(isinstance(node, ast.Constant) and type(node.value) is kind)
    return node.value


def field(node):
    kind = method(node, "models")
    values = {"BooleanField": bool, "IntegerField": int, "CharField": str, "TextField": str}
    value_type = values[kind]
    require(not node.args)
    params = arguments(node, ["default", "max_length", "blank", "null", "db_index"])
    columns = {"kind": kind, "blank": False, "null": False, "db_index": False}
    for key, value in params.items():
        expected = {"default": value_type, "max_length": int}.get(key, bool)
        columns[key] = literal(value, expected)
    require(("max_length" in columns) == (kind == "CharField"))
    if kind == "CharField":
        require(columns["max_length"] > 0 and len(columns.get("default", "")) <= columns["max_length"])
    return columns


def schema(fields):
    return {name: field(ast.parse("models." + spec, mode="eval").body) for name, spec in fields.items()}


def upgrade(operations, model, before):
    signatures = {
        "RemoveField": ["model_name", "name"],
        "RenameField": ["model_name", "old_name", "new_name"],
        "AddField": ["model_name", "name", "field", "preserve_default"],
        "AlterField": ["model_name", "name", "field", "preserve_default"],
    }
    fields = before.copy()
    rows = {name: ("original", name) for name in fields}
    require(isinstance(operations, ast.List))
    for call in operations.elts:
        op = method(call, "migrations")
        args = arguments(call, signatures[op])
        require(literal(args["model_name"], str).lower() == model.lower())
        name = literal(args["new_name" if op == "RenameField" else "name"], str)
        require(name.isidentifier() and name not in ("id", "pk"))
        if op == "RemoveField":
            del fields[name], rows[name]
        elif op == "RenameField":
            old = literal(args["old_name"], str)
            require(name not in fields)
            fields[name] = fields.pop(old)
            rows[name] = rows.pop(old)
        else:
            new = field(args["field"])
            if op == "AddField":
                require(name not in fields and "default" in new)
                rows[name] = ("fresh", new["kind"], new["default"])
            else:
                # The study allows widening a column but never casts or truncation.
                old = fields[name]
                require(old["kind"] == new["kind"] and old.get("max_length", 0) <= new.get("max_length", 0))
            if "preserve_default" in args and not literal(args["preserve_default"], bool):
                new.pop("default", None)
            fields[name] = new
    return fields, rows


def grade(data):
    model = data["model"]
    before, target = schema(data["before"]), schema(data["target"])
    expected = {}
    for key, spec in target.items():
        old = data["origins"].get(key, key)
        expected[key] = ("original", old) if old in before else ("fresh", spec["kind"], spec["default"])
    checks = {"declarations": False, "schema": False, "rows": False}
    invalid = (SyntaxError, ValueError, KeyError, TypeError, RecursionError, OverflowError)
    try:
        fields = body(data.get("models"), "from django.db import models", model, "models.Model")
        checks["declarations"] = {key: field(node) for key, node in fields.items()} == target
    except invalid:
        pass
    try:
        parts = body(data.get("migration"), "from django.db import migrations, models", "Migration", "migrations.Migration")
        require(set(parts) == {"operations", "dependencies"})
        deps = ast.Assign(targets=[ast.Name(id="dependencies", ctx=ast.Store())], value=parts["dependencies"])
        require(same(deps, f'dependencies = [("{data["app"]}", "0001_initial")]'))
        fields, rows = upgrade(parts["operations"], model, before)
        checks["schema"] = fields == target
        checks["rows"] = rows == expected
    except invalid:
        pass
    return checks


print(json.dumps(grade(json.load(sys.stdin))))
