from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from io import StringIO
import json
from threading import Thread
import unittest

from queuepilot.simulation import BASELINE, CANDIDATE, Ticket, compare, experiment, generate, read_csv, simulate
from queuepilot.web import Workshop


class SimulationTests(unittest.TestCase):
    def test_fcfs_wait_is_measured_to_service_start(self):
        tickets = [Ticket(0, 10, 30), Ticket(0, 5, 30), Ticket(4, 5, 30)]
        result = simulate(tickets, [1, 1, 1, 1], sla=10)
        self.assertEqual(result["served"], 3)
        self.assertEqual(result["p90_wait"], 11)
        self.assertEqual(result["mean_wait"], 7)
        self.assertEqual(result["within_sla"], 2)
        self.assertEqual(result["sla_rate"], 66.67)

    def test_patience_wins_tie_with_service_completion(self):
        tickets = [Ticket(0, 10, 30), Ticket(2, 5, 8)]
        result = simulate(tickets, [1, 1, 1, 1])
        self.assertEqual(result["left"], 1)
        self.assertEqual(result["served"], 1)

    def test_staff_increase_releases_queue_before_another_arrival(self):
        tickets = [Ticket(110, 30, 30), Ticket(115, 5, 30)]
        result = simulate(tickets, [1, 2, 2, 2])
        self.assertEqual(result["served"], 2)
        self.assertEqual(result["p90_wait"], 5)

    def test_staff_decrease_allows_departing_counter_to_finish(self):
        tickets = [Ticket(110, 30, 30), Ticket(111, 20, 30), Ticket(120, 5, 30)]
        result = simulate(tickets, [2, 1, 1, 1])
        self.assertEqual(result["served"], 3)
        self.assertEqual(result["p90_wait"], 20)
        self.assertEqual(result["staff_hours"], 10)

    def test_closing_and_zero_counters_have_distinct_outcomes(self):
        tickets = [Ticket(0, 5, 20), Ticket(479, 5, 20)]
        result = simulate(tickets, [0, 0, 0, 0])
        self.assertEqual((result["served"], result["left"], result["closed"]), (0, 1, 1))
        self.assertEqual(result["sla_rate"], 0)
        self.assertIsNone(result["p90_wait"])

    def test_same_workload_and_accounting(self):
        tickets = generate("semester", 42)
        self.assertEqual(tickets, generate("semester", 42))
        self.assertNotEqual(tickets, generate("semester", 43))
        report = compare(tickets, BASELINE, CANDIDATE)
        self.assertEqual(report["delta"]["staff_hours"], 0)
        for result in (report["baseline"], report["candidate"]):
            self.assertEqual(result["arrivals"], len(tickets))
            self.assertEqual(result["arrivals"], result["served"] + result["left"] + result["closed"])
            self.assertEqual(sum(slot["arrivals"] for slot in result["slots"]), len(tickets))

    def test_paired_experiment_preserves_identical_plan(self):
        result = experiment("quiet", 22, 8, BASELINE, BASELINE)
        self.assertEqual(result["daily_sla_change_pp"], [0] * 8)
        self.assertEqual(result["day_bootstrap_95_ci_pp"], [0, 0])

    def test_csv_validation(self):
        header = "arrival,service_minutes,patience_minutes\n"
        self.assertEqual(read_csv(StringIO(header + "09:02,7.5,15\n")), [Ticket(2, 7.5, 15)])
        for invalid in ("17:00,5,10", "11:60,5,10", "09:32,nan,15", "12:00,7,0"):
            with self.subTest(invalid=invalid), self.assertRaisesRegex(ValueError, "line 2"):
                read_csv(StringIO(header + invalid))

    def test_invalid_plans_and_targets_are_rejected(self):
        for bad_plan in ([0, True, 0, 0], [3, 14, 1, 0], [2, 2, 2], "2,2,2,2"):
            with self.subTest(plan=bad_plan), self.assertRaises(ValueError):
                simulate([], bad_plan)
        with self.assertRaises(ValueError):
            simulate([], BASELINE, sla=121)


class WorkshopTests(unittest.TestCase):
    def test_page_and_compare_endpoint(self):
        with ThreadingHTTPServer(("127.0.0.1", 0), Workshop) as server:
            worker = Thread(target=server.serve_forever, kwargs={"poll_interval": .02}, daemon=True)
            worker.start()
            conn = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            try:
                conn.request("GET", "/")
                page = conn.getresponse()
                self.assertEqual(page.status, 200)
                self.assertIn(b"Help desk staffing planner", page.read())
                conn.request("POST", "/api/compare", body=json.dumps({"candidate": [0, 0, 0, 0]}))
                response = conn.getresponse()
                self.assertEqual(response.status, 200)
                report = json.loads(response.read())
                self.assertEqual(report["candidate"]["served"], 0)
                self.assertEqual(report["candidate"]["arrivals"], report["baseline"]["arrivals"])
                conn.request("POST", "/api/compare", body=json.dumps({"seed": None}))
                response = conn.getresponse()
                self.assertEqual(response.status, 400)
                self.assertIn(b"seed", response.read())
            finally:
                conn.close()
                server.shutdown()
                worker.join()
