"""Which person to follow. No ML imports, so it can be tested on its own."""
import json

LOST_FRAMES = 30  # frames without the locked person before giving up on them


def pick(ids, boxes, x, y):
    """Id of the smallest box (cx, cy, w, h) containing the point, else None."""
    hits = [(w * h, i) for i, (cx, cy, w, h) in zip(ids, boxes) if abs(x - cx) <= w / 2 and abs(y - cy) <= h / 2]
    return min(hits)[1] if hits else None


class Lock:
    def __init__(self):
        self.mode, self.target, self.lost = "auto", None, 0  # auto | manual (clicked) | off

    def handle(self, payload, ids, boxes, width, height):
        """A tracker/select message: {"mode": "auto"|"off"} or a click {"x": 0..1, "y": 0..1}. Bad input is ignored."""
        try:
            msg = json.loads(payload)
            if msg.get("mode") in ("auto", "off"):
                self.mode, self.target, self.lost = msg["mode"], None, 0
                return
            chosen = pick(ids, boxes, float(msg["x"]) * width, float(msg["y"]) * height)
        except (ValueError, TypeError, KeyError, AttributeError):
            return
        if chosen is not None:  # a click on empty space changes nothing
            self.mode, self.target, self.lost = "manual", chosen, 0

    def update(self, ids, boxes):
        """Index of the person to follow in this frame, or None."""
        if self.mode == "off":
            return None
        if self.target in ids:
            self.lost = 0
            return ids.index(self.target)
        if self.target is not None:
            self.lost += 1
            if self.lost <= LOST_FRAMES:
                return None
            self.target = None
        if self.mode == "auto" and ids:  # a clicked person is never swapped for someone else
            i = max(range(len(ids)), key=lambda n: boxes[n][2] * boxes[n][3])  # largest
            self.target, self.lost = ids[i], 0
            return i
        return None
