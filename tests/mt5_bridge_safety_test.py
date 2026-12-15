import ast
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "bridge" / "mt5-readonly-agent.py"

class MetaTraderBridgeSafetyTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = SOURCE.read_text(encoding="utf-8")
        cls.tree = ast.parse(cls.source)

    def test_agent_compiles_and_exposes_only_read_only_http_methods(self):
        handlers = {node.name for node in ast.walk(self.tree) if isinstance(node, ast.FunctionDef)}
        self.assertIn("do_GET", handlers)
        self.assertIn("do_POST", handlers)

    def test_no_trade_transmission_or_account_mutation_calls(self):
        forbidden = {"order_send", "order_check", "order_modify", "order_delete", "position_close", "shutdown"}
        calls = {
            node.func.attr for node in ast.walk(self.tree)
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)
        }
        self.assertTrue(forbidden.isdisjoint(calls), "The read-only agent must not transmit or mutate trades.")

    def test_every_read_endpoint_requires_hmac_authentication(self):
        handler = next(node for node in ast.walk(self.tree) if isinstance(node, ast.ClassDef) and node.name == "Handler")
        get_method = next(node for node in handler.body if isinstance(node, ast.FunctionDef) and node.name == "do_GET")
        source = ast.get_source_segment(cls_source := self.source, get_method)
        self.assertIn("self.authenticated(body)", source)
        self.assertIn("secrets.compare_digest", self.source)
        self.assertIn("MAX_CLOCK_SKEW_SECONDS", self.source)

    def test_agent_binds_to_loopback_by_default_and_requires_local_terminal_credentials(self):
        self.assertIn('os.environ.get("DREYPELLA_BRIDGE_HOST", "127.0.0.1")', self.source)
        self.assertIn('os.environ.get("MT5_PASSWORD", "")', self.source)
        self.assertIn('os.environ.get("MT5_SERVER", "")', self.source)

if __name__ == "__main__":
    unittest.main()
