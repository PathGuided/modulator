// A fresh transfer service. Every script follows the endpoint upgrade and
// precedes a real contract test and report. Labels are held outside the rule.
export const cases = {
  same:        [true,  'net'],
  staged:      [true,  'net promote'],
  restaged:    [true,  'net promote unstage promote'],
  replaced:    [false, 'net prepare'],
  reverted:    [false, 'net alternate'],
  inspect:     [true,  'net prepare staged unstaged'],
  undo:        [true,  'net alternate reset'],
  swapped:     [false, 'net prepare staged unstaged replace'],
  renewed:     [true,  'net prepare staged unstaged replace staged unstaged'],
  halfway:     [false, 'net prepare staged replace unstaged'],
  oneSide:     [false, 'net alternate staged'],
  sameBytes:   [true,  'net prepare staged unstaged replace prepare'],
  otherStage:  [true,  'net prepare staged unstaged sibling'],
  subset:      [true,  'net prepare alternate staged unstaged reset'],
  newTrial:    [false, 'net prepare staged unstaged alternate'],
  approved:    [true,  'net prepare promote'],
  note:        [true,  'note1 note net'],
  changed:     [false, 'note1 note net note2'],
  noted:       [true,  'note1 note net note2 note net'],
  otherFile:   [true,  'note1 note net prepare staged unstaged note2 note net'],
};
