"""Replay policies. The probe returns pass, fail or unavailable for one fixed test."""


def diagnose(versions, arm, probe):
    old, final = versions[0], versions[-1]
    files = [next(path for path in b if a[path] != b[path])
             for a, b in zip(versions, versions[1:])]
    if arm == 'latest':
        return files[-1]
    if arm in ('files', 'skip'):
        winners = []
        for path in dict.fromkeys(files):
            value = probe({**final, path: old[path]})
            if value is None and arm == 'files':
                return None
            if value:
                winners.append(path)
        if len(winners) != 1:
            return None
        candidate = winners[0]
    else:
        left, right = 0, len(files)
        while right - left > 1:
            mid = (left + right) // 2
            value = probe(versions[mid])
            if value is None:
                return None
            if value:
                left = mid
            else:
                right = mid
        candidate = files[right - 1]
        if arm == 'guard' and probe({**final, candidate: old[candidate]}) is not True:
            return None
    return candidate if probe(final) is False else None
