// Each entry is a literal, unique replacement in the pinned development tree.
export const calibration = {
  'dev-go-01': [
    ['args.go', 'if _, ok := seen[arg]; ok {', 'if _, ok := seen[arg]; !ok {'],
  ],
  'dev-go-02': [
    ['command.go', 'c.PrintErrln(cmd.ErrPrefix(), err.Error())', 'c.PrintErrln(c.ErrPrefix(), err.Error())'],
    ['command.go', 'parents = append([]*Command{p}, parents...)', 'parents = append(parents, p)'],
  ],
};

export const faults = {
  'dev-go-03': [
    ['args.go', 'if len(cmd.ValidArgs) > 0 {', 'if len(cmd.ValidArgs) > 0 && len(args) > 1 {'],
  ],
  'dev-go-04': [
    ['command.go', 'fn := c.getVersionTemplateFunc()', 'fn := defaultVersionFunc'],
  ],
  'dev-go-05': [
    ['command.go', 'c.iflags.SetNormalizeFunc(c.globNormFunc)', 'c.Flags().SetNormalizeFunc(c.globNormFunc)'],
    ['command.go', 'c.lflags.SortFlags = c.Flags().SortFlags', 'c.lflags.SortFlags = true'],
  ],
  'dev-go-06': [
    ['command.go', 'flags := c.Flags()\n\tmissingFlagNames :=', 'flags := c.LocalFlags()\n\tmissingFlagNames :='],
  ],
  'dev-go-07': [
    ['command.go', 'flag.ParseErrorsAllowlist(c.FParseErrWhitelist)', 'flag.ParseErrorsAllowlist(c.Root().FParseErrWhitelist)'],
  ],
  'dev-go-08': [
    ['command.go', 'if suggestByLevenshtein || suggestByPrefix {', 'if suggestByLevenshtein && suggestByPrefix {'],
    ['command.go', 'if commandNameMatches(a, s) {', 'if a == s {'],
  ],
};
