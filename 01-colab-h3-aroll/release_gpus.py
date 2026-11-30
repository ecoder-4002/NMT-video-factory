#!/usr/bin/env python3
"""用 OAuth2 查询 assignment，按本次运行状态释放 Colab GPU。"""
import argparse
import contextlib
import json
import math
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import time


def oauth_state():
    from colab_cli.common import state

    if callable(getattr(state, "init", None)):
        state.init(auth="oauth2")
    else:
        # google-colab-cli 0.8.0 在 CLI callback 中配置 State，没有 init。
        from colab_cli.auth import AuthProvider
        state.auth_provider = AuthProvider.OAUTH2
    return state


def worker(operation, endpoint=None):
    """隔离 OAuth 和 HTTP 调用，主进程可硬性终止卡死的调用。"""
    try:
        # 鉴权或 HTTP 错误的原始内容可能含有令牌，只返回异常类型。
        with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink):
            state = oauth_state()
            if operation == "list":
                result = [item.endpoint for item in state.client.list_assignments()]
            elif operation == "session":
                # 只读本地会话，避免 get_session() 刷新令牌或清除条目。
                local = state.store.get(endpoint)
                result = local.endpoint if local else None
            else:
                state.client.unassign(endpoint)
                result = None
        print(json.dumps({"result": result}))
    except (Exception, SystemExit) as exc:
        print(json.dumps({"error": type(exc).__name__}))


def call_api(operation, endpoint, timeout):
    if timeout <= 0:
        raise TimeoutError
    args = [sys.executable, os.path.abspath(__file__), "--_worker", operation]
    if endpoint is not None:
        args.append(endpoint)
    proc = subprocess.run(
        args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, text=True, timeout=timeout, check=True,
        env={**os.environ, "COLAB_CLI_REQUEST_TIMEOUT": str(timeout)},
    )
    response = json.loads(proc.stdout)
    if "error" in response:
        raise RuntimeError(response["error"])
    return response["result"]


def retry(operation, endpoint, until, timeout, attempts):
    label = operation if endpoint is None else f"{operation} {endpoint!r}"
    for attempt in range(1, attempts + 1):
        remaining = until - time.monotonic()
        if remaining <= 0:
            break
        try:
            return call_api(operation, endpoint, min(timeout, remaining))
        except (subprocess.TimeoutExpired, TimeoutError):
            reason = "超时"
        except RuntimeError as exc:
            reason = str(exc)
        except Exception as exc:
            reason = type(exc).__name__
        print(f"[GPU] {label} 第 {attempt}/{attempts} 次失败（{reason}）",
              file=sys.stderr, flush=True)
        if attempt < attempts:
            time.sleep(max(0, min(1, until - time.monotonic())))
    raise RuntimeError(f"{label} 未完成")


def save_state(path, state, *, create=False):
    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", prefix=".h3_state_tmp.", dir=path.parent, delete=False,
    ) as handle:
        temp = Path(handle.name)
        try:
            json.dump(state, handle, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
            if create:
                os.link(temp, path)
            else:
                os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def load_state(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("endpoints"), list):
        raise ValueError("状态文件需要 endpoints 列表")
    for key in ("endpoints", "before", "after"):
        values = data.get(key)
        if key != "endpoints" and values is None:
            continue
        if not isinstance(values, list) or any(
            not isinstance(value, str) or not value.strip() for value in values
        ):
            raise ValueError(f"状态文件的 {key} 无效")
    return data


def local_endpoint(session, timeout):
    try:
        return call_api("session", session, timeout)
    except (subprocess.SubprocessError, OSError, ValueError, RuntimeError, TimeoutError):
        return None


def snapshot(path, session=None, result=None):
    deadline = time.monotonic() + 38
    if session is not None:
        before = retry("list", None, deadline, 12, 3)
        save_state(path, {"session": session, "before": before, "after": None, "endpoints": []},
                   create=True)
        print(f"[GPU] 本次运行状态: {path}", flush=True)
        return 0

    data = load_state(path)
    before = set(data["before"])
    endpoint = local_endpoint(data["session"], 5)
    if not data["endpoints"] and endpoint and endpoint not in before:
        # 先持久化直接证据，即使第二次查询超时也能按 endpoint 收尾。
        data["endpoints"] = [endpoint]
        save_state(path, data)

    try:
        data["after"] = retry("list", None, deadline, 12, 3)
    except RuntimeError:
        print("[GPU] 无法取得开卡后快照", file=sys.stderr)
        return 0 if data["endpoints"] else 1

    added = set(data["after"]) - before
    # 只有 new 报成功且新增唯一时，才在无本地记录的情况下使用差集。
    if not data["endpoints"] and endpoint is None and result == "ok" and len(added) == 1:
        data["endpoints"] = sorted(added)
    save_state(path, data)
    if data["endpoints"]:
        return 0
    if result == "refused" and endpoint is None and not added:
        return 3
    return 1


def scope_warning(path):
    command = f"{shlex.quote(sys.executable)} {shlex.quote(os.path.abspath(__file__))}"
    print("!!! GPU 清理报警：无法确认本次运行的 endpoint !!!", file=sys.stderr)
    if path is not None:
        print(f"[GPU] 状态文件: {path}", file=sys.stderr)
    print(f"[GPU] 手动检查: {command} --dry-run", file=sys.stderr)
    print(f"[GPU] 确认 endpoint 后可用: {command} --endpoint <ID>", file=sys.stderr)
    print(f"[GPU] 仅当确认可以清空账号: {command} --all --yes", file=sys.stderr)


def state_endpoints(path, timeout, *, dry_run):
    data = load_state(path)
    if data["endpoints"]:
        return set(data["endpoints"])
    if isinstance(data.get("session"), str) and data["session"] and data.get("before") is not None:
        endpoint = local_endpoint(data["session"], timeout)
        if endpoint and endpoint not in data["before"]:
            if not dry_run:
                data["endpoints"] = [endpoint]
                save_state(path, data)
            return {endpoint}
    raise ValueError("状态文件尚无可确认的 endpoint")


def release(targets, dry_run, timeout, attempts, budget):
    deadline = time.monotonic() + budget
    # 保留最终查验时间。targets 为 None 时作用域为整个账号。
    reserve = min(timeout * attempts + attempts - 1, budget / 2)

    try:
        if dry_run:
            active = set(retry("list", None, deadline, timeout, attempts))
        else:
            try:
                initial = set(retry("list", None, deadline - reserve, timeout, attempts))
                to_release = initial if targets is None else initial & targets
                for endpoint in sorted(to_release):
                    try:
                        retry("unassign", endpoint, deadline - reserve, timeout, attempts)
                        print(f"[GPU] 已释放: {endpoint!r}", flush=True)
                    except RuntimeError as exc:
                        print(f"[GPU] {exc}", file=sys.stderr, flush=True)
            except RuntimeError as exc:
                print(f"[GPU] {exc}", file=sys.stderr, flush=True)
            active = set(retry("list", None, deadline, timeout, attempts))
    except RuntimeError:
        print("[GPU] 目标及其余 assignment 数量: 未知", flush=True)
        print("!!! GPU 清理报警：无法复查目标 assignment !!!", file=sys.stderr)
        return 1

    remaining = active if targets is None else active & targets
    if dry_run:
        for endpoint in sorted(remaining):
            print(f"[GPU] assignment: {endpoint!r}")
    print(f"[GPU] 目标剩余 assignment: {len(remaining)}", flush=True)
    print(f"[GPU] 账号其余 assignment: {len(active - remaining)}", flush=True)
    if remaining and not dry_run:
        for endpoint in remaining:
            print(f"[GPU] 仍存在: {endpoint!r}", file=sys.stderr)
        print("!!! GPU 清理报警：目标 assignment 仍在运行 !!!", file=sys.stderr)
        return 1
    return 0


def positive_seconds(value):
    seconds = float(value)
    if not math.isfinite(seconds) or seconds <= 0:
        raise argparse.ArgumentTypeError("请输入大于 0 的有限秒数")
    return seconds


def main():
    parser = argparse.ArgumentParser(
        description=__doc__,
        epilog="请使用安装了 google-colab-cli 的 Python。",
    )
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument("--state", type=Path, help="本次运行的状态文件，默认查找当前目录唯一一份")
    scope.add_argument("--endpoint", help="指定一个 endpoint")
    scope.add_argument("--all", action="store_true", help="选择账号下全部 assignment，需要确认")
    parser.add_argument("--yes", action="store_true", help="确认 --all")
    parser.add_argument("--dry-run", action="store_true", help="只列出目标，无作用域时列出整个账号")
    parser.add_argument("--timeout", type=positive_seconds, default=12, help="单次调用超时，默认 12 秒")
    parser.add_argument("--attempts", type=int, default=3, help="每项最多尝试几次，默认 3 次")
    parser.add_argument("--budget", type=positive_seconds, default=120, help="总时间上限，默认 120 秒")
    args = parser.parse_args()
    if args.attempts < 1:
        parser.error("--attempts 至少为 1")
    if args.yes and not args.all:
        parser.error("--yes 仅用于 --all")
    if args.all and not args.yes:
        if not sys.stdin.isatty():
            parser.error("--all 需要 --yes 或交互确认")
        try:
            answer = input("选择账号下全部 Colab assignment？输入 yes 确认: ")
        except (EOFError, KeyboardInterrupt):
            answer = ""
        if answer.strip().lower() != "yes":
            parser.error("未确认 --all")

    targets = None
    if args.endpoint is not None:
        if not args.endpoint.strip():
            parser.error("--endpoint 需要有效的 ID")
        targets = {args.endpoint}
    elif args.state is not None or not (args.all or args.dry_run):
        path = args.state
        if path is None:
            candidates = list(Path.cwd().glob(".h3_run_state.*.json"))
            default = Path(".h3_run_state.json")
            if default.is_file():
                candidates.append(default)
            if len(candidates) != 1:
                print("[GPU] 当前目录需要唯一状态文件，或用 --state 指定。", file=sys.stderr)
                scope_warning(None)
                return 1
            path = candidates[0]
        try:
            targets = state_endpoints(path, min(args.timeout, args.budget), dry_run=args.dry_run)
        except (OSError, ValueError) as exc:
            print(f"[GPU] {exc}", file=sys.stderr)
            scope_warning(path)
            return 1
    return release(targets, args.dry_run, args.timeout, args.attempts, args.budget)


if __name__ == "__main__":
    if len(sys.argv) >= 3 and sys.argv[1] == "--_worker":
        worker(*sys.argv[2:])
    elif len(sys.argv) == 4 and sys.argv[1] in ("--_snapshot-before", "--_snapshot-after"):
        option, path, value = sys.argv[1:]
        try:
            if option == "--_snapshot-before":
                sys.exit(snapshot(Path(path), session=value))
            sys.exit(snapshot(Path(path), result=value))
        except (KeyError, OSError, RuntimeError, ValueError) as exc:
            sys.exit(f"[GPU] 无法保存开卡快照: {exc}")
    else:
        sys.exit(main())
