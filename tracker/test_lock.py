"""Run: python3 test_lock.py"""
from config import LOST_FRAMES
from lock import Lock, pick

ids, boxes = [1, 2], [(50, 50, 100, 100), (60, 60, 20, 20)]  # person 2 stands inside person 1's box
assert pick(ids, boxes, 60, 60) == 2
assert pick(ids, boxes, 5, 5) == 1
assert pick(ids, boxes, 500, 500) is None

lock = Lock()
assert lock.update(ids, boxes) == 0  # auto: largest

lock.handle(b'{"x": 0.6, "y": 0.6}', ids, boxes, 100, 100)
assert (lock.mode, lock.target) == ("manual", 2)
for bad in (b"nope", b"[1]", b'{"x": "a", "y": 0}', b"{}"):
    lock.handle(bad, ids, boxes, 100, 100)
assert lock.target == 2

for _ in range(LOST_FRAMES + 5):  # clicked person leaves: don't jump to someone else
    assert lock.update([1], boxes[:1]) is None
assert lock.target is None

lock.handle(b'{"mode": "off"}', ids, boxes, 100, 100)
assert lock.update(ids, boxes) is None
lock.handle(b'{"mode": "auto"}', ids, boxes, 100, 100)
assert lock.update(ids, boxes) == 0
lock = Lock()
assert lock.update([1], [(50, 50, 40, 80)]) == 0
assert lock.update([7, 8], [(300, 50, 60, 120), (60, 55, 40, 80)]) == 1  # new id where they were: same person
assert lock.target == 8
assert lock.update([7], [(300, 50, 60, 120)]) is None  # gone: wait, don't jump to someone far away
print("lock OK")
