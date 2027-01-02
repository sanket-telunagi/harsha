"""Rich-powered terminal UI helpers for the Harsha / Tester CLI."""

from __future__ import annotations

from collections.abc import Sequence

from rich import box
from rich.console import Console
from rich.panel import Panel
from rich.table import Table
from rich.text import Text

console = Console(highlight=False)

STATUS_STYLES: dict[str, tuple[str, str]] = {
    "ok": ("OK", "bold green"),
    "warn": ("WARN", "bold yellow"),
    "error": ("FAIL", "bold red"),
    "info": ("INFO", "bold cyan"),
    "missing": ("MISSING", "dim yellow"),
}


def status_badge(status: str) -> Text:
    label, style = STATUS_STYLES.get(status.lower(), (status.upper(), "bold white"))
    return Text(label, style=style)


def render_banner(
    *,
    title: str,
    version: str,
    git_sha: str,
    build_seq: int,
    subtitle: str | None = None,
) -> None:
    header = Text()
    header.append(title, style="bold white")
    header.append(f"  v{version}", style="bold cyan")
    header.append("  |  ", style="dim")
    header.append(f"sha {git_sha}", style="magenta")
    header.append("  |  ", style="dim")
    header.append(f"build_seq {build_seq}", style="dim white")
    if subtitle:
        header.append(f"\n{subtitle}", style="dim")
    console.print(
        Panel(
            header,
            border_style="cyan",
            box=box.ROUNDED,
            padding=(0, 2),
        )
    )


def render_doctor_table(
    rows: Sequence[tuple[str, str, str, str]],
    *,
    healthy: bool,
    warnings: Sequence[str] = (),
    telemetry: Sequence[tuple[str, str]] = (),
) -> None:
    table = Table(
        title="[bold cyan]Environment & Health Checks[/]",
        title_justify="left",
        box=box.ROUNDED,
        border_style="dim",
        header_style="bold dim",
        expand=True,
    )
    table.add_column("Check", style="bold white", no_wrap=True, min_width=16)
    table.add_column("Status", no_wrap=True, width=9)
    table.add_column("Details", style="white", overflow="fold")
    for name, status, detail, _hint in rows:
        table.add_row(name, status_badge(status), detail)
    console.print(table)

    if telemetry:
        t_table = Table(
            title="[bold magenta]System & Storage Telemetry[/]",
            title_justify="left",
            box=box.ROUNDED,
            border_style="dim",
            header_style="bold dim",
            expand=True,
        )
        t_table.add_column("Metric", style="bold white", no_wrap=True, min_width=18)
        t_table.add_column("Value", style="cyan")
        for metric, value in telemetry:
            t_table.add_row(metric, value)
        console.print(t_table)

    for warn in warnings:
        console.print(f"[bold yellow]![/] [yellow]{warn}[/]")

    if healthy and not warnings:
        console.print(
            Panel(
                "[bold green]All checks passed.[/]",
                border_style="green",
                box=box.ROUNDED,
                padding=(0, 2),
            )
        )
    elif healthy:
        console.print(
            Panel(
                f"[bold yellow]Healthy with {len(warnings)} warning(s).[/] "
                "[dim]Run `harsha doctor --init` if migrations are pending.[/]",
                border_style="yellow",
                box=box.ROUNDED,
                padding=(0, 2),
            )
        )
    else:
        console.print(
            Panel(
                "[bold red]One or more checks failed.[/] "
                "[dim]Review the FAIL rows above.[/]",
                border_style="red",
                box=box.ROUNDED,
                padding=(0, 2),
            )
        )


def render_commands_groups(
    *,
    exe: str,
    version: str,
    git_sha: str,
    build_seq: int,
    groups: Sequence[tuple[str, str, Sequence[tuple[str, str]]]],
) -> None:
    render_banner(
        title="Harsha CLI",
        version=version,
        git_sha=git_sha,
        build_seq=build_seq,
        subtitle=f"Filter by topic: {exe} commands <serve|doctor|build|update|db|tools>",
    )
    for key, title, items in groups:
        table = Table(
            title=f"[bold magenta]{title}[/]  [dim]({exe} commands {key})[/]",
            title_justify="left",
            box=box.ROUNDED,
            border_style="dim",
            show_header=False,
            pad_edge=True,
            expand=True,
        )
        table.add_column("Command", style="bold cyan", no_wrap=True)
        table.add_column("Description", style="white")
        for cmd, desc in items:
            table.add_row(cmd, desc)
        console.print(table)
