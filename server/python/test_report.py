import unittest

from report import analyse, uniform_timing


def game(i, result, times, rated=True):
    return {"id": str(i), "white": 1, "black": 2, "rated": rated, "result": result, "times": times}


class ReportTests(unittest.TestCase):
    def test_uniform_timing(self):
        self.assertTrue(uniform_timing([2000] * 25))
        self.assertFalse(uniform_timing([500, 9000] * 15))
        self.assertFalse(uniform_timing([2000] * 5))

    def test_repeated_short_wins_are_flagged_only_when_rated(self):
        self.assertEqual(len(analyse([game(i, "1-0", [900, 800]) for i in range(4)])), 1)
        self.assertEqual(analyse([game(i, "1-0", [900, 800], rated=False) for i in range(4)]), [])


if __name__ == "__main__":
    unittest.main()
