"""Which person to follow. No ML imports, so it can be tested on its own."""
import json

from config import LOST_FRAMES


def pick(ids, boxes, x, y):
    """Id of the smallest box (cx, cy, w, h) containing the point, else None."""
    hits = [(w * h, i) for i, (cx, cy, w, h) in zip(ids, boxes) if abs(x - cx) <= w / 2 and abs(y - cy) <= h / 2]
    return min(hits)[1] if hits else None


class Lock:
    def __init__(self):
        self.mode, self.target, self.lost = "auto", None, 0  # auto | manual (clicked) | off
        self.box = None  # where the target was last seen

    def handle(self, payload, ids, boxes, width, height):
        """A tracker/select message: {"mode": "auto"|"off"} or a click {"x": 0..1, "y": 0..1}. Bad input is ignored."""
        try:
            msg = json.loads(payload)
            if msg.get("mode") in ("auto", "off"):
                self.mode, self.target, self.lost, self.box = msg["mode"], None, 0, None
                return
            chosen = pick(ids, boxes, float(msg["x"]) * width, float(msg["y"]) * height)
        except (ValueError, TypeError, KeyError, AttributeError):
            return
        if chosen is not None:  # a click on empty space changes nothing
            self.mode, self.target, self.lost, self.box = "manual", chosen, 0, None

    def update(self, ids, boxes):
        """Index of the person to follow in this frame, or None."""
        if self.mode == "off":
            return None
        if self.target in ids:
            i = ids.index(self.target)
            self.lost, self.box = 0, boxes[i]
            return i
        if self.mode == "auto" and self.target is not None and self.box is not None:
            # The tracker often gives the same person a new id: take over whoever is where they just were.
            x, y, w, h = self.box
            near = [n for n, (cx, cy, _, _) in enumerate(boxes) if abs(cx - x) < w and abs(cy - y) < h / 2]
            if near:
                i = min(near, key=lambda n: abs(boxes[n][0] - x) + abs(boxes[n][1] - y))
                self.target, self.lost, self.box = ids[i], 0, boxes[i]
                return i
        if self.target is not None:
            self.lost += 1
            if self.lost <= LOST_FRAMES:
                return None
            self.target, self.box = None, None
        if self.mode == "auto" and ids:  # a clicked person is never swapped for someone else
            i = max(range(len(ids)), key=lambda n: boxes[n][2] * boxes[n][3])  # largest
            self.target, self.lost, self.box = ids[i], 0, boxes[i]
            return i
        return None
