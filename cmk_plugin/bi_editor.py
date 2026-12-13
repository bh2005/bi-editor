# BI Editor – Eintrag im Setup-Menü unter „Business Intelligence“.
#
# Liegt nach der MKP-Installation unter
#   local/lib/python3/cmk/gui/plugins/wato/bi_editor.py
# und wird von Checkmk beim Laden der GUI-Plugins (Namespace cmk.gui.plugins.wato)
# importiert. Der Editor selbst ist eine statische Seite unter
#   local/share/check_mk/web/htdocs/bi-editor/
# und spricht direkt mit der REST-API der Site – mit den Rechten des angemeldeten
# Benutzers. Er braucht also weder Backend noch Dienst.
#
# Geprüft gegen Checkmk 2.5 (cmk.gui.watolib.main_menu). Ältere Versionen werden
# über Import-Fallbacks bedient; schlägt alles fehl, bleibt der Editor über die URL
# erreichbar und Checkmk läuft unbeeinträchtigt weiter.

try:
    from cmk.gui.i18n import _
    from cmk.gui.watolib.main_menu import ABCMainModule, MainModuleTopic, main_module_registry

    try:  # 2.5
        from cmk.gui.bi._config import MainModuleTopicBI as _TOPIC
    except ImportError:  # 2.3 / 2.4
        from cmk.gui.wato._main_module_topics import MainModuleTopicBI as _TOPIC  # type: ignore[no-redef]

    try:  # 2.5: Icons sind typisiert
        from cmk.gui.type_defs import IconNames, StaticIcon

        _ICON: object = StaticIcon(IconNames.aggr)
    except ImportError:
        _ICON = "aggr"

    class MainModuleBIEditor(ABCMainModule):
        @property
        def mode_or_url(self) -> str:
            # Enthält „/“ → Checkmk verwendet den Wert unverändert als (relative) URL.
            return "bi-editor/index.html"

        @property
        def topic(self) -> MainModuleTopic:
            return _TOPIC

        @property
        def title(self) -> str:
            return _("BI Editor (visual)")

        @property
        def icon(self):  # type: ignore[no-untyped-def]
            return _ICON

        @property
        def permission(self) -> None | str:
            return "bi_rules"

        @property
        def description(self) -> str:
            return _("Edit BI packs, rules and aggregations as a tree with live state preview")

        @property
        def sort_index(self) -> int:
            return 71

        @property
        def is_show_more(self) -> bool:
            return False

        @classmethod
        def main_menu_search_terms(cls) -> list[str]:
            return ["bi", "business intelligence", "editor", "aggregation"]

        @classmethod
        def megamenu_search_terms(cls) -> list[str]:  # 2.3 / 2.4
            return cls.main_menu_search_terms()

    main_module_registry.register(MainModuleBIEditor)
except Exception:  # pragma: no cover - darf die GUI nie stören
    pass
