from datetime import date, datetime

from flask import request, jsonify
from flask_jwt_extended import jwt_required, get_jwt_identity
from sqlalchemy.exc import IntegrityError

from ..extensions import db
from ..models import User


def _coerce_value(column, value):
    """The frontend sends plain JSON (empty strings for unset dates, ISO
    strings for set ones). SQLAlchemy's Date/DateTime columns need real
    date/datetime objects or None - never a string, empty or otherwise.
    """
    col_type = column.type.__class__.__name__
    if col_type in ("Date", "DateTime"):
        if value in (None, ""):
            return None
        if isinstance(value, (datetime, date)):
            if col_type == "Date" and isinstance(value, datetime):
                return value.date()
            return value
        if isinstance(value, str):
            clean_str = value.strip()
            if not clean_str:
                return None
            try:
                iso_value = clean_str[:-1] + "+00:00" if clean_str.endswith("Z") else clean_str
                parsed = datetime.fromisoformat(iso_value)
                return parsed.date() if col_type == "Date" else parsed
            except Exception:
                for fmt in (
                    "%Y-%m-%dT%H:%M:%S",
                    "%Y-%m-%dT%H:%M",
                    "%Y-%m-%d %H:%M:%S",
                    "%Y-%m-%d %H:%M",
                    "%Y-%m-%d",
                    "%m/%d/%Y %I:%M %p",
                    "%m/%d/%Y",
                ):
                    try:
                        parsed = datetime.strptime(clean_str, fmt)
                        return parsed.date() if col_type == "Date" else parsed
                    except Exception:
                        continue
    if col_type == "JSON":
        if value in (None, ""):
            return []
        if isinstance(value, str):
            import json
            try:
                return json.loads(value)
            except Exception:
                return []
        return value
    return value


def _apply_fields(model, obj, data):
    columns = {c.name: c for c in model.__table__.columns}
    for key, value in data.items():
        if key in columns and key != "id":
            setattr(obj, key, _coerce_value(columns[key], value))


def _missing_required_fields(model, obj):
    """Columns that are NOT NULL, have no default, and are still empty -
    catches a bad create request before it hits the database as a 500."""
    missing = []
    for column in model.__table__.columns:
        if column.primary_key or column.nullable:
            continue
        if column.default is not None or column.server_default is not None:
            continue
        if getattr(obj, column.name, None) in (None, ""):
            missing.append(column.name)
    return missing


def current_user():
    uid = get_jwt_identity()
    if not uid:
        return None
    user = User.query.get(uid)
    if not user or user.status in ("inactive", "suspended", "terminated", "deleted"):
        return None
    if user.role != "admin" and user.status != "pending":
        from ..models import Employee
        emp = Employee.query.filter((Employee.user_id == user.id) | (Employee.email == user.email)).first()
        if not emp or emp.status != "active":
            return None
    return user


def _is_admin(user):
    if user is None:
        return False
    if user.role == "admin":
        return True
    try:
        from ..models import Employee
        emp = Employee.query.filter((Employee.user_id == user.id) | (Employee.email == user.email)).first()
        if emp and emp.role in ("Super Administrator", "Administrator", "Director of Operations", "Chief Executive Officer"):
            return True
        if emp and any(term in (emp.position or "").lower() for term in ("chief executive officer", "ceo", "chief executive", "managing director")):
            return True
        if (user.email or "").strip().lower() in ("cmutovhe@epicnetworkgroup.com", "ceo.test@epicnetworkgroup.com", "epiccons.za@gmail.com"):
            return True
    except Exception:
        pass
    return False


def check_permission(rule, user, obj, owner_field):
    """rule is one of: 'any', 'admin', 'owner_or_admin'.

    For 'owner_or_admin' with no obj yet (create), any authenticated user
    is allowed - ownership only applies to update/delete on an existing row.
    """
    if rule == "any":
        return user is not None
    if rule == "admin":
        return _is_admin(user)
    if rule == "owner_or_admin":
        if user is None:
            return False
        if _is_admin(user):
            return True
        if obj is None:
            return True
        owner_val = getattr(obj, owner_field, None)
        if owner_val and (owner_val == user.id or str(owner_val) == str(user.id)):
            return True
        from ..models import Employee
        emp = Employee.query.filter((Employee.user_id == user.id) | (Employee.email == user.email)).first()
        if emp and owner_val and (owner_val == emp.id or str(owner_val) == str(emp.id)):
            return True
        sub_val = getattr(obj, "submitted_by_id", None)
        if sub_val and (sub_val == user.id or str(sub_val) == str(user.id)):
            return True
        if emp and sub_val and (sub_val == emp.id or str(sub_val) == str(emp.id)):
            return True
        return False
    return False


def register_entity(
    bp,
    model,
    name,
    create="any",
    update="any",
    delete="any",
    owner_field="created_by_id",
    list_filter=None,
    before_create=None,
    before_delete=None,
    before_update=None,
    after_update=None,
    after_create=None,
):
    """Registers GET (list/filter), POST, PATCH, DELETE routes for one entity
    under /<name>, mirroring the base44 SDK's list/filter/create/update/delete shape.
    """

    def list_entity():
        query = model.query
        table_cols = {c.name: c for c in model.__table__.columns}
        for key, value in request.args.items():
            if key in ("sort", "limit"):
                continue
            if hasattr(model, key):
                col = table_cols.get(key)
                filter_val = value
                if col is not None:
                    col_type = col.type.__class__.__name__
                    if col_type == "Boolean" and isinstance(value, str):
                        low = value.strip().lower()
                        if low in ("true", "1", "yes"):
                            filter_val = True
                        elif low in ("false", "0", "no"):
                            filter_val = False
                    elif col_type == "Integer" and isinstance(value, str):
                        try:
                            filter_val = int(value)
                        except ValueError:
                            pass
                query = query.filter(getattr(model, key) == filter_val)

        sort = request.args.get("sort")
        if sort:
            desc = sort.startswith("-")
            field = sort[1:] if desc else sort
            if hasattr(model, field):
                column = getattr(model, field)
                query = query.order_by(column.desc() if desc else column.asc())

        limit = request.args.get("limit", type=int)

        try:
            if list_filter:
                all_objs = query.all()
                user = current_user()
                all_objs = list_filter(all_objs, user)
                if limit and limit > 0:
                    all_objs = all_objs[:limit]
            else:
                if limit and limit > 0:
                    query = query.limit(limit)
                all_objs = query.all()

            return jsonify([obj.to_dict() for obj in all_objs])
        except Exception as e:
            import logging
            logging.getLogger("api").exception("Failed to query %s: %s", getattr(model, "__name__", "Model"), e)
            return jsonify({"error": f"Failed to retrieve {getattr(model, '__name__', 'records')}: {str(e)}"}), 500

    def create_entity():
        user = current_user()
        if not check_permission(create, user, None, owner_field):
            return jsonify({"error": "forbidden"}), 403
        data = request.get_json(silent=True) or {}
        obj = model()
        _apply_fields(model, obj, data)
        if hasattr(model, owner_field) and not getattr(obj, owner_field, None) and user is not None:
            setattr(obj, owner_field, user.id)
        if before_create:
            err = before_create(obj, user, data)
            if err:
                return jsonify({"error": err}), 400
        missing = _missing_required_fields(model, obj)
        if missing:
            return jsonify({"error": f"Missing required field(s): {', '.join(missing)}"}), 400
        db.session.add(obj)
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            return jsonify({"error": "Could not save - a database constraint was violated."}), 400
        if after_create:
            try:
                after_create(obj, user, data)
            except Exception:
                pass
        return jsonify(obj.to_dict()), 201

    def update_entity(entity_id):
        obj = model.query.get_or_404(entity_id)
        user = current_user()
        if not check_permission(update, user, obj, owner_field):
            return jsonify({"error": "forbidden"}), 403
        data = request.get_json(silent=True) or {}
        if before_update:
            import inspect
            sig = inspect.signature(before_update)
            if len(sig.parameters) >= 3:
                err = before_update(obj, user, data)
            else:
                err = before_update(obj, user)
            if err:
                return jsonify({"error": err}), 400
        _apply_fields(model, obj, data)
        missing = _missing_required_fields(model, obj)
        if missing:
            return jsonify({"error": f"Missing required field(s): {', '.join(missing)}"}), 400
        if after_update:
            after_update(obj, user)
        try:
            db.session.commit()
        except IntegrityError:
            db.session.rollback()
            return jsonify({"error": "Could not save - a database constraint was violated."}), 400
        return jsonify(obj.to_dict())

    def delete_entity(entity_id):
        obj = model.query.get_or_404(entity_id)
        user = current_user()
        if not check_permission(delete, user, obj, owner_field):
            return jsonify({"error": "forbidden"}), 403
        if before_delete:
            err = before_delete(obj, user)
            if err:
                return jsonify({"error": err}), 400
        db.session.delete(obj)
        db.session.commit()
        return "", 204

    bp.add_url_rule(f"/{name}", endpoint=f"list_{name}", view_func=jwt_required()(list_entity), methods=["GET"])
    bp.add_url_rule(f"/{name}", endpoint=f"create_{name}", view_func=jwt_required()(create_entity), methods=["POST"])
    bp.add_url_rule(
        f"/{name}/<entity_id>", endpoint=f"update_{name}", view_func=jwt_required()(update_entity), methods=["PATCH"]
    )
    bp.add_url_rule(
        f"/{name}/<entity_id>", endpoint=f"delete_{name}", view_func=jwt_required()(delete_entity), methods=["DELETE"]
    )
