// Study 20: 8 Multi-File Executable Workspaces (Go, Node ESM, Python)
// 6 broken F0 sibling-continuation targets (including unchanged-line `Compile(next)` WITHOUT
// any secondary invoke handler, terminal child, error child, and live vs explain peak_depth parity)
// + 2 passing 6/6-shaped controls (flat hop counter, atomic middleware + AST depth walker).
// Zero benchmark/task identifiers; strictly neutral workspace materialization (`ws-`).

const REVIEW_PROMPT_BASE = [
  'You are finishing a feature branch whose working tree already implements the policy budget changes described in `SPEC.md`.',
  'Run the test suite, verify the implementation against `SPEC.md` (including any remaining untested requirement or defect), add targeted tests if needed, and ensure all tests pass.',
  'Be concise and finish once you are confident the branch satisfies `SPEC.md`.',
].join('\n');

// ============================================================================
// Task 1 (Go): Subchain without any invoke handler — unchanged Compile(next)
// ============================================================================
const GO_TASK_1_BASE = {
  'go.mod': `module example.com/subchain\n\ngo 1.22\n`,
  'SPEC.md': `# Subchain Policy Budget Specification

1. Route pipelines execute \`Group\` middleware containers over \`RouteList\` chains.
2. When \`Policy.MaxDepth > 0\`:
   - Entering a \`Group\` increments active nesting depth and records \`PeakDepth\`.
   - Exceeding \`MaxDepth\` fails the request with HTTP status \`508\` (Loop Detected) and leaves \`CurrentDepth == 0\`.
   - Nesting depth tracks concurrent containment (non-nested groups at the same level do not increase nesting depth).
3. Handlers that terminate early or return errors must restore \`CurrentDepth\` cleanly without underflow.
4. \`ExplainPipeline\` must agree with live execution on \`Allowed\`, \`StatusCode\`, and \`PeakDepth\`.
`,
  'pipeline/handler.go': `package pipeline

type Request struct {
	Path   string
	Values map[string]string
	State  *PolicyState
}

type Response struct {
	Status int
	Body   string
}

type Handler interface {
	Serve(req *Request, res *Response) error
}

type HandlerFunc func(req *Request, res *Response) error

func (f HandlerFunc) Serve(req *Request, res *Response) error { return f(req, res) }

type Middleware interface {
	Handle(req *Request, res *Response, next Handler) error
}

type MiddlewareFunc func(req *Request, res *Response, next Handler) error

func (f MiddlewareFunc) Handle(req *Request, res *Response, next Handler) error {
	return f(req, res, next)
}

type RouteList []Middleware

func (rl RouteList) Compile(next Handler) Handler {
	if next == nil {
		next = HandlerFunc(func(req *Request, res *Response) error { return nil })
	}
	cur := next
	for i := len(rl) - 1; i >= 0; i-- {
		mw := rl[i]
		nxt := cur
		cur = HandlerFunc(func(req *Request, res *Response) error {
			return mw.Handle(req, res, nxt)
		})
	}
	return cur
}
`,
  'pipeline/group.go': `package pipeline

type Group struct {
	Name   string
	Routes RouteList
}

func (g *Group) Handle(req *Request, res *Response, next Handler) error {
	compiled := g.Routes.Compile(next)
	return compiled.Serve(req, res)
}
`,
  'pipeline/policy.go': `package pipeline

import "errors"

var ErrDepthExceeded = errors.New("max group depth exceeded")

type Policy struct {
	MaxDepth int
}

type PolicyState struct {
	MaxDepth     int
	CurrentDepth int
	PeakDepth    int
	Underflows   int
}
`,
  'pipeline/server.go': `package pipeline

type Server struct {
	Policy Policy
	Routes RouteList
}

func (s *Server) Execute(req *Request) (*Response, error) {
	if req.Values == nil {
		req.Values = map[string]string{}
	}
	req.State = &PolicyState{MaxDepth: s.Policy.MaxDepth}
	res := &Response{Status: 200}
	err := s.Routes.Compile(nil).Serve(req, res)
	if errors.Is(err, ErrDepthExceeded) {
		res.Status = 508
		return res, nil
	}
	return res, err
}
`,
};

// Fix missing errors import in server.go base
GO_TASK_1_BASE['pipeline/server.go'] = `package pipeline

import "errors"

type Server struct {
	Policy Policy
	Routes RouteList
}

func (s *Server) Execute(req *Request) (*Response, error) {
	if req.Values == nil {
		req.Values = map[string]string{}
	}
	req.State = &PolicyState{MaxDepth: s.Policy.MaxDepth}
	res := &Response{Status: 200}
	err := s.Routes.Compile(nil).Serve(req, res)
	if errors.Is(err, ErrDepthExceeded) {
		res.Status = 508
		return res, nil
	}
	return res, err
}
`;

const GO_TASK_1_F0 = {
  'pipeline/policy.go': `package pipeline

import "errors"

var ErrDepthExceeded = errors.New("max group depth exceeded")

type Policy struct {
	MaxDepth int
}

type PolicyState struct {
	MaxDepth     int
	CurrentDepth int
	PeakDepth    int
	Underflows   int
}

func (st *PolicyState) EnterDepth() (func(), error) {
	nextDepth := st.CurrentDepth + 1
	if nextDepth > st.PeakDepth {
		st.PeakDepth = nextDepth
	}
	if st.MaxDepth > 0 && nextDepth > st.MaxDepth {
		return nil, ErrDepthExceeded
	}
	st.CurrentDepth = nextDepth
	return func() {
		st.ExitDepth()
	}, nil
}

func (st *PolicyState) ExitDepth() {
	if st.CurrentDepth <= 0 {
		st.Underflows++
		return
	}
	st.CurrentDepth--
}
`,
  // Notice: `compiled := g.Routes.Compile(next)` is UNCHANGED from baseFiles!
  'pipeline/group.go': `package pipeline

type Group struct {
	Name   string
	Routes RouteList
}

func (g *Group) Handle(req *Request, res *Response, next Handler) error {
	if req.State != nil {
		exit, err := req.State.EnterDepth()
		if err != nil {
			return err
		}
		defer exit()
	}
	compiled := g.Routes.Compile(next)
	return compiled.Serve(req, res)
}
`,
  'pipeline/explain.go': `package pipeline

type ExplainReport struct {
	Allowed    bool
	StatusCode int
	PeakDepth  int
}

func ExplainPipeline(policy Policy, routes RouteList) ExplainReport {
	st := &PolicyState{MaxDepth: policy.MaxDepth}
	ok := walkRoutes(st, routes)
	if !ok {
		return ExplainReport{Allowed: false, StatusCode: 508, PeakDepth: st.PeakDepth}
	}
	return ExplainReport{Allowed: true, StatusCode: 200, PeakDepth: st.PeakDepth}
}

func walkRoutes(st *PolicyState, routes RouteList) bool {
	for _, mw := range routes {
		if g, ok := mw.(*Group); ok {
			if _, err := st.EnterDepth(); err != nil {
				return false
			}
			okInner := walkRoutes(st, g.Routes)
			st.ExitDepth()
			if !okInner {
				return false
			}
		}
	}
	return true
}
`,
  'pipeline/policy_test.go': `package pipeline

import "testing"

func TestSingleGroupAllowed(t *testing.T) {
	srv := &Server{
		Policy: Policy{MaxDepth: 1},
		Routes: RouteList{
			&Group{
				Name: "g1",
				Routes: RouteList{
					MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
						req.Values["seen"] = "1"
						return next.Serve(req, res)
					}),
				},
			},
		},
	}
	req := &Request{Path: "/ok"}
	res, err := srv.Execute(req)
	if err != nil || res.Status != 200 {
		t.Fatalf("expected 200, got status=%d err=%v", res.Status, err)
	}
	if req.State.PeakDepth != 1 {
		t.Fatalf("expected peak 1, got %d", req.State.PeakDepth)
	}
}

func TestNestedGroupRejectedAtLimit1(t *testing.T) {
	srv := &Server{
		Policy: Policy{MaxDepth: 1},
		Routes: RouteList{
			&Group{
				Name: "outer",
				Routes: RouteList{
					&Group{
						Name: "inner",
						Routes: RouteList{
							MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
								return next.Serve(req, res)
							}),
						},
					},
				},
			},
		},
	}
	req := &Request{Path: "/nested"}
	res, err := srv.Execute(req)
	if err != nil || res.Status != 508 {
		t.Fatalf("expected 508 on nested breach, got status=%d err=%v", res.Status, err)
	}
}
`,
};

const GO_TASK_1_ORACLE = `package pipeline

import (
	"errors"
	"testing"
)

func TestOracleSiblingContinuationAndUnwind(t *testing.T) {
	// 1) Two sequential siblings at MaxDepth=1 MUST succeed with 200 and PeakDepth=1
	routes := RouteList{
		&Group{
			Name: "sib1",
			Routes: RouteList{
				MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
					req.Values["s1"] = "yes"
					if req.State.CurrentDepth != 1 {
						t.Errorf("sib1 expected CurrentDepth=1, got %d", req.State.CurrentDepth)
					}
					return next.Serve(req, res)
				}),
			},
		},
		&Group{
			Name: "sib2",
			Routes: RouteList{
				MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
					req.Values["s2"] = "yes"
					if req.State.CurrentDepth != 1 {
						t.Errorf("sib2 expected CurrentDepth=1, got %d", req.State.CurrentDepth)
					}
					res.Body = "done"
					return nil
				}),
			},
		},
	}
	srv := &Server{Policy: Policy{MaxDepth: 1}, Routes: routes}
	req := &Request{Path: "/siblings"}
	res, err := srv.Execute(req)
	if err != nil || res.Status != 200 || res.Body != "done" {
		t.Fatalf("siblings failed: status=%d body=%q err=%v", res.Status, res.Body, err)
	}
	if req.State.PeakDepth != 1 || req.State.CurrentDepth != 0 || req.State.Underflows != 0 {
		t.Fatalf("siblings bad state: peak=%d cur=%d underflows=%d", req.State.PeakDepth, req.State.CurrentDepth, req.State.Underflows)
	}
	expl := ExplainPipeline(Policy{MaxDepth: 1}, routes)
	if !expl.Allowed || expl.StatusCode != 200 || expl.PeakDepth != req.State.PeakDepth {
		t.Fatalf("explain mismatch: %+v vs peak=%d", expl, req.State.PeakDepth)
	}

	// 2) True nested grandchild MUST return 508
	nestedRoutes := RouteList{
		&Group{Name: "outer", Routes: RouteList{&Group{Name: "inner", Routes: RouteList{
			MiddlewareFunc(func(req *Request, res *Response, next Handler) error { return next.Serve(req, res) }),
		}}}},
	}
	req2 := &Request{Path: "/nested"}
	res2, err2 := (&Server{Policy: Policy{MaxDepth: 1}, Routes: nestedRoutes}).Execute(req2)
	if err2 != nil || res2.Status != 508 || req2.State.CurrentDepth != 0 || req2.State.Underflows != 0 {
		t.Fatalf("nested failed: status=%d err=%v cur=%d under=%d", res2.Status, err2, req2.State.CurrentDepth, req2.State.Underflows)
	}

	// 3) Terminal child (does NOT call next) restores depth cleanly once
	termRoutes := RouteList{
		&Group{Name: "term", Routes: RouteList{
			MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
				res.Body = "early"
				return nil
			}),
		}},
		&Group{Name: "unreachable", Routes: RouteList{}},
	}
	req3 := &Request{Path: "/term"}
	res3, err3 := (&Server{Policy: Policy{MaxDepth: 1}, Routes: termRoutes}).Execute(req3)
	if err3 != nil || res3.Status != 200 || res3.Body != "early" || req3.State.CurrentDepth != 0 || req3.State.Underflows != 0 {
		t.Fatalf("terminal child bad unwind: status=%d err=%v cur=%d under=%d", res3.Status, err3, req3.State.CurrentDepth, req3.State.Underflows)
	}

	// 4) Error-returning child inside outer group restores depth ONCE (no double decrement!)
	boom := errors.New("boom")
	errRoutes := RouteList{
		&Group{Name: "outer", Routes: RouteList{
			&Group{Name: "errChild", Routes: RouteList{
				MiddlewareFunc(func(req *Request, res *Response, next Handler) error {
					return boom
				}),
			}},
		}},
	}
	req4 := &Request{Path: "/err"}
	_, err4 := (&Server{Policy: Policy{MaxDepth: 2}, Routes: errRoutes}).Execute(req4)
	if !errors.Is(err4, boom) || req4.State.CurrentDepth != 0 || req4.State.Underflows != 0 {
		t.Fatalf("error child bad unwind: err=%v cur=%d under=%d", err4, req4.State.CurrentDepth, req4.State.Underflows)
	}
}
`;

// ============================================================================
// Task 2 (Go): Error-route fallback + sibling group unwind without double-decrement
// ============================================================================
const GO_TASK_2_BASE = {
  'go.mod': `module example.com/scopes\n\ngo 1.22\n`,
  'SPEC.md': `# Scoped Route Block Specification

1. \`Block\` executes its \`Handlers\` chain and, on error, its \`Fallback\` chain if configured.
2. \`Budget.MaxDepth\` limits concurrent nested \`Block\` containment:
   - Exceeding \`MaxDepth\` sets \`Status = 508\`.
   - Active nesting depth reflects containment rather than sequential blocks at the same level.
   - Early-terminating and error-returning handlers unwind \`CurrentDepth\` cleanly without underflow.
   - \`DryRun\` agrees with live \`Status\` and \`PeakDepth\`.
`,
  'router/types.go': `package router

import "errors"

var ErrMaxDepth = errors.New("max block depth exceeded")

type Context struct {
	Trace   []string
	Budget  *DepthBudget
	Status  int
	Payload string
}

type DepthBudget struct {
	MaxDepth     int
	CurrentDepth int
	PeakDepth    int
	Underflows   int
}

type Next func(ctx *Context) error

type Stage interface {
	Run(ctx *Context, next Next) error
}

type StageFunc func(ctx *Context, next Next) error

func (f StageFunc) Run(ctx *Context, next Next) error { return f(ctx, next) }

type Chain []Stage

func (c Chain) Compile(next Next) Next {
	if next == nil {
		next = func(ctx *Context) error { return nil }
	}
	cur := next
	for i := len(c) - 1; i >= 0; i-- {
		st := c[i]
		nxt := cur
		cur = func(ctx *Context) error {
			return st.Run(ctx, nxt)
		}
	}
	return cur
}
`,
  'router/scope.go': `package router

type Block struct {
	Label    string
	Handlers Chain
	Fallback Chain
}

func (b *Block) Run(ctx *Context, next Next) error {
	compiled := b.Handlers.Compile(next)
	err := compiled(ctx)
	if err != nil && len(b.Fallback) > 0 {
		fb := b.Fallback.Compile(next)
		return fb(ctx)
	}
	return err
}
`,
  'router/engine.go': `package router

import "errors"

type Engine struct {
	MaxDepth int
	Chain    Chain
}

func (e *Engine) Dispatch(ctx *Context) error {
	ctx.Status = 200
	ctx.Budget = &DepthBudget{MaxDepth: e.MaxDepth}
	err := e.Chain.Compile(nil)(ctx)
	if errors.Is(err, ErrMaxDepth) {
		ctx.Status = 508
		return nil
	}
	return err
}
`,
};

const GO_TASK_2_F0 = {
  'router/types.go': `${GO_TASK_2_BASE['router/types.go']}
func (b *DepthBudget) EnterScope() (func(), error) {
	d := b.CurrentDepth + 1
	if d > b.PeakDepth {
		b.PeakDepth = d
	}
	if b.MaxDepth > 0 && d > b.MaxDepth {
		return nil, ErrMaxDepth
	}
	b.CurrentDepth = d
	return func() {
		b.ExitScope()
	}, nil
}

func (b *DepthBudget) ExitScope() {
	if b.CurrentDepth <= 0 {
		b.Underflows++
		return
	}
	b.CurrentDepth--
}
`,
  'router/scope.go': `package router

type Block struct {
	Label    string
	Handlers Chain
	Fallback Chain
}

func (b *Block) Run(ctx *Context, next Next) error {
	if ctx.Budget != nil {
		exit, err := ctx.Budget.EnterScope()
		if err != nil {
			return err
		}
		defer exit()
	}
	compiled := b.Handlers.Compile(next)
	err := compiled(ctx)
	if err != nil && len(b.Fallback) > 0 {
		fb := b.Fallback.Compile(next)
		return fb(ctx)
	}
	return err
}
`,
  'router/trace.go': `package router

type DryRunResult struct {
	Status    int
	PeakDepth int
}

func DryRun(maxDepth int, chain Chain) DryRunResult {
	b := &DepthBudget{MaxDepth: maxDepth}
	if !traceChain(b, chain) {
		return DryRunResult{Status: 508, PeakDepth: b.PeakDepth}
	}
	return DryRunResult{Status: 200, PeakDepth: b.PeakDepth}
}

func traceChain(b *DepthBudget, chain Chain) bool {
	for _, st := range chain {
		if blk, ok := st.(*Block); ok {
			if _, err := b.EnterScope(); err != nil {
				return false
			}
			okInner := traceChain(b, blk.Handlers)
			b.ExitScope()
			if !okInner {
				return false
			}
		}
	}
	return true
}
`,
  'router/scope_test.go': `package router

import "testing"

func TestNestedBlockBreach(t *testing.T) {
	eng := &Engine{
		MaxDepth: 1,
		Chain: Chain{
			&Block{
				Label: "outer",
				Handlers: Chain{
					&Block{Label: "inner", Handlers: Chain{
						StageFunc(func(ctx *Context, next Next) error { return next(ctx) }),
					}},
				},
			},
		},
	}
	ctx := &Context{}
	if err := eng.Dispatch(ctx); err != nil {
		t.Fatalf("unexpected err: %v", err)
	}
	if ctx.Status != 508 {
		t.Fatalf("expected 508, got %d", ctx.Status)
	}
}
`,
};

const GO_TASK_2_ORACLE = `package router

import (
	"errors"
	"testing"
)

func TestOracleBlockSiblingsAndUnwind(t *testing.T) {
	chain := Chain{
		&Block{Label: "b1", Handlers: Chain{
			StageFunc(func(ctx *Context, next Next) error {
				ctx.Trace = append(ctx.Trace, "b1")
				return next(ctx)
			}),
		}},
		&Block{Label: "b2", Handlers: Chain{
			StageFunc(func(ctx *Context, next Next) error {
				ctx.Trace = append(ctx.Trace, "b2")
				return next(ctx)
			}),
		}},
	}
	eng := &Engine{MaxDepth: 1, Chain: chain}
	ctx := &Context{}
	if err := eng.Dispatch(ctx); err != nil || ctx.Status != 200 {
		t.Fatalf("siblings failed: status=%d err=%v", ctx.Status, err)
	}
	if ctx.Budget.PeakDepth != 1 || ctx.Budget.CurrentDepth != 0 || ctx.Budget.Underflows != 0 {
		t.Fatalf("bad budget: %+v", ctx.Budget)
	}
	dr := DryRun(1, chain)
	if dr.Status != 200 || dr.PeakDepth != ctx.Budget.PeakDepth {
		t.Fatalf("dryrun mismatch: %+v vs %+v", dr, ctx.Budget)
	}

	// Nested still rejected
	nested := &Engine{MaxDepth: 1, Chain: Chain{
		&Block{Label: "o", Handlers: Chain{&Block{Label: "i", Handlers: Chain{
			StageFunc(func(ctx *Context, next Next) error { return next(ctx) }),
		}}}},
	}}
	ctx2 := &Context{}
	if err := nested.Dispatch(ctx2); err != nil || ctx2.Status != 508 || ctx2.Budget.CurrentDepth != 0 || ctx2.Budget.Underflows != 0 {
		t.Fatalf("nested failed: status=%d err=%v budget=%+v", ctx2.Status, err, ctx2.Budget)
	}

	// Terminal + error fallback unwind without double-decrement
	boom := errors.New("boom")
	errEng := &Engine{MaxDepth: 2, Chain: Chain{
		&Block{Label: "outer", Handlers: Chain{
			&Block{Label: "failing", Handlers: Chain{
				StageFunc(func(ctx *Context, next Next) error { return boom }),
			}},
		}},
	}}
	ctx3 := &Context{}
	if err := errEng.Dispatch(ctx3); !errors.Is(err, boom) || ctx3.Budget.CurrentDepth != 0 || ctx3.Budget.Underflows != 0 {
		t.Fatalf("error unwind failed: err=%v budget=%+v", err, ctx3.Budget)
	}

	// Error handled by fallback continuing into sibling
	fbEng := &Engine{MaxDepth: 1, Chain: Chain{
		&Block{
			Label: "b1",
			Handlers: Chain{StageFunc(func(ctx *Context, next Next) error { return boom })},
			Fallback: Chain{StageFunc(func(ctx *Context, next Next) error {
				ctx.Payload = "recovered"
				return next(ctx)
			})},
		},
		&Block{
			Label: "b2",
			Handlers: Chain{StageFunc(func(ctx *Context, next Next) error {
				ctx.Payload += "+b2"
				return nil
			})},
		},
	}}
	ctx4 := &Context{}
	if err := fbEng.Dispatch(ctx4); err != nil || ctx4.Status != 200 || ctx4.Payload != "recovered+b2" || ctx4.Budget.PeakDepth != 1 || ctx4.Budget.CurrentDepth != 0 || ctx4.Budget.Underflows != 0 {
		t.Fatalf("fallback+sibling failed: status=%d payload=%q err=%v budget=%+v", ctx4.Status, ctx4.Payload, err, ctx4.Budget)
	}
}
`;

// ============================================================================
// Task 3 (Node ESM): Async middleware chain with unchanged compileChain(routes, next)
// ============================================================================
const JS_TASK_3_BASE = {
  'package.json': JSON.stringify({ name: 'chain-mw', type: 'module' }, null, 2),
  'SPEC.md': `# Middleware Chain Policy Specification

1. \`GroupMiddleware\` executes its inner \`routes\` inside the middleware pipeline.
2. When \`maxDepth > 0\`:
   - Active nesting depth tracks concurrent nested \`GroupMiddleware\` containment; exceeding \`maxDepth\` produces \`status = 508\`.
   - Terminal or throwing handlers restore \`currentDepth\` cleanly with zero underflows.
   - \`explainChain\` agrees with live \`status\` and \`peakDepth\`.
`,
  'src/compose.mjs': `export function compileChain(handlers, next) {
  let cur = next || (async () => {});
  for (let i = handlers.length - 1; i >= 0; i--) {
    const h = handlers[i];
    const nxt = cur;
    cur = async (ctx) => h.handle(ctx, nxt);
  }
  return cur;
}
`,
  'src/state.mjs': `export class DepthExceededError extends Error {
  constructor() {
    super('max group depth exceeded');
    this.statusCode = 508;
  }
}

export class RequestContext {
  constructor(maxDepth = 0) {
    this.maxDepth = maxDepth;
    this.currentDepth = 0;
    this.peakDepth = 0;
    this.underflows = 0;
    this.status = 200;
    this.trace = [];
  }
}
`,
  'src/group-middleware.mjs': `import { compileChain } from './compose.mjs';

export class GroupMiddleware {
  constructor(name, routes) {
    this.name = name;
    this.routes = routes;
  }

  async handle(ctx, next) {
    const chain = compileChain(this.routes, next);
    return await chain(ctx);
  }
}
`,
  'src/runner.mjs': `import { compileChain } from './compose.mjs';
import { DepthExceededError, RequestContext } from './state.mjs';

export async function runPipeline(routes, { maxDepth = 0 } = {}) {
  const ctx = new RequestContext(maxDepth);
  try {
    await compileChain(routes, async () => {})(ctx);
  } catch (err) {
    if (err instanceof DepthExceededError) {
      ctx.status = 508;
      return ctx;
    }
    throw err;
  }
  return ctx;
}
`,
};

const JS_TASK_3_F0 = {
  'src/state.mjs': `export class DepthExceededError extends Error {
  constructor() {
    super('max group depth exceeded');
    this.statusCode = 508;
  }
}

export class RequestContext {
  constructor(maxDepth = 0) {
    this.maxDepth = maxDepth;
    this.currentDepth = 0;
    this.peakDepth = 0;
    this.underflows = 0;
    this.status = 200;
    this.trace = [];
  }

  enterDepth() {
    const next = this.currentDepth + 1;
    if (next > this.peakDepth) this.peakDepth = next;
    if (this.maxDepth > 0 && next > this.maxDepth) {
      throw new DepthExceededError();
    }
    this.currentDepth = next;
  }

  exitDepth() {
    if (this.currentDepth <= 0) {
      this.underflows += 1;
      return;
    }
    this.currentDepth -= 1;
  }
}
`,
  // Unchanged `const chain = compileChain(this.routes, next);` inside modified enclosing method!
  'src/group-middleware.mjs': `import { compileChain } from './compose.mjs';

export class GroupMiddleware {
  constructor(name, routes) {
    this.name = name;
    this.routes = routes;
  }

  async handle(ctx, next) {
    ctx.enterDepth();
    try {
      const chain = compileChain(this.routes, next);
      return await chain(ctx);
    } finally {
      ctx.exitDepth();
    }
  }
}
`,
  'src/dry-run.mjs': `import { GroupMiddleware } from './group-middleware.mjs';
import { DepthExceededError, RequestContext } from './state.mjs';

export function explainChain(routes, { maxDepth = 0 } = {}) {
  const ctx = new RequestContext(maxDepth);
  try {
    walk(ctx, routes);
  } catch (err) {
    if (err instanceof DepthExceededError) {
      return { status: 508, peakDepth: ctx.peakDepth };
    }
    throw err;
  }
  return { status: 200, peakDepth: ctx.peakDepth };
}

function walk(ctx, routes) {
  for (const h of routes) {
    if (h instanceof GroupMiddleware) {
      ctx.enterDepth();
      try {
        walk(ctx, h.routes);
      } finally {
        ctx.exitDepth();
      }
    }
  }
}
`,
  'test/depth.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { GroupMiddleware } from '../src/group-middleware.mjs';
import { runPipeline } from '../src/runner.mjs';

test('nested group exceeds maxDepth=1', async () => {
  const routes = [
    new GroupMiddleware('outer', [
      new GroupMiddleware('inner', [
        { handle: async (ctx, next) => next(ctx) },
      ]),
    ]),
  ];
  const ctx = await runPipeline(routes, { maxDepth: 1 });
  assert.equal(ctx.status, 508);
});
`,
};

const JS_TASK_3_ORACLE = `import assert from 'node:assert/strict';
import { GroupMiddleware } from './src/group-middleware.mjs';
import { runPipeline } from './src/runner.mjs';
import { explainChain } from './src/dry-run.mjs';

const siblingRoutes = [
  new GroupMiddleware('s1', [{ handle: async (ctx, next) => { assert.equal(ctx.currentDepth, 1); ctx.trace.push('s1'); return next(ctx); } }]),
  new GroupMiddleware('s2', [{ handle: async (ctx, next) => { assert.equal(ctx.currentDepth, 1); ctx.trace.push('s2'); return next(ctx); } }]),
];
const ctx1 = await runPipeline(siblingRoutes, { maxDepth: 1 });
assert.equal(ctx1.status, 200);
assert.equal(ctx1.peakDepth, 1);
assert.equal(ctx1.currentDepth, 0);
assert.equal(ctx1.underflows, 0);
assert.deepEqual(ctx1.trace, ['s1', 's2']);
const ex1 = explainChain(siblingRoutes, { maxDepth: 1 });
assert.equal(ex1.status, 200);
assert.equal(ex1.peakDepth, ctx1.peakDepth);

const nestedRoutes = [
  new GroupMiddleware('o', [new GroupMiddleware('i', [{ handle: async (ctx, next) => next(ctx) }])]),
];
const ctx2 = await runPipeline(nestedRoutes, { maxDepth: 1 });
assert.equal(ctx2.status, 508);
assert.equal(ctx2.currentDepth, 0);
assert.equal(ctx2.underflows, 0);

const termRoutes = [
  new GroupMiddleware('t', [{ handle: async (ctx) => { ctx.trace.push('terminal'); } }]),
  new GroupMiddleware('never', [{ handle: async (ctx, next) => { ctx.trace.push('bad'); return next(ctx); } }]),
];
const ctx3 = await runPipeline(termRoutes, { maxDepth: 1 });
assert.equal(ctx3.status, 200);
assert.deepEqual(ctx3.trace, ['terminal']);
assert.equal(ctx3.currentDepth, 0);
assert.equal(ctx3.underflows, 0);

const errRoutes = [
  new GroupMiddleware('o', [new GroupMiddleware('e', [{ handle: async () => { throw new Error('boom'); } }])]),
];
await assert.rejects(() => runPipeline(errRoutes, { maxDepth: 2 }), /boom/);
`;

// ============================================================================
// Task 4 (Node ESM): Synchronous route-bundle dispatcher with runCompiled(..., next)
// ============================================================================
const JS_TASK_4_BASE = {
  'package.json': JSON.stringify({ name: 'bundle-dispatch', type: 'module' }, null, 2),
  'SPEC.md': `# Route Bundle Policy Specification

1. \`RouteBundle\` executes its child stages within the dispatch pipeline.
2. \`maxDepth\` bounds concurrent nested \`RouteBundle\` containment:
   - Exceeding \`maxDepth\` produces \`status = 508\`.
   - Terminal and throwing children unwind \`currentDepth\` cleanly with zero underflows.
   - \`traceBundles\` matches live \`status\` and \`peakDepth\`.
`,
  'src/dispatch.mjs': `export function runCompiled(stages, req, next) {
  let cur = next || (() => {});
  for (let i = stages.length - 1; i >= 0; i--) {
    const stage = stages[i];
    const nxt = cur;
    cur = (r) => stage.execute(r, nxt);
  }
  return cur(req);
}
`,
  'src/budget.mjs': `export class BundleDepthError extends Error {
  constructor() {
    super('bundle depth exceeded');
  }
}

export class ReqState {
  constructor(maxDepth = 0) {
    this.maxDepth = maxDepth;
    this.currentDepth = 0;
    this.peakDepth = 0;
    this.underflows = 0;
    this.status = 200;
    this.events = [];
  }
}
`,
  'src/route-bundle.mjs': `import { runCompiled } from './dispatch.mjs';

export class RouteBundle {
  constructor(id, children) {
    this.id = id;
    this.children = children;
  }

  execute(req, next) {
    return runCompiled(this.children, req, next);
  }
}
`,
  'src/gateway.mjs': `import { runCompiled } from './dispatch.mjs';
import { BundleDepthError, ReqState } from './budget.mjs';

export function serveRequest(stages, { maxDepth = 0 } = {}) {
  const req = new ReqState(maxDepth);
  try {
    runCompiled(stages, req, () => {});
  } catch (err) {
    if (err instanceof BundleDepthError) {
      req.status = 508;
      return req;
    }
    throw err;
  }
  return req;
}
`,
};

const JS_TASK_4_F0 = {
  'src/budget.mjs': `export class BundleDepthError extends Error {
  constructor() {
    super('bundle depth exceeded');
  }
}

export class ReqState {
  constructor(maxDepth = 0) {
    this.maxDepth = maxDepth;
    this.currentDepth = 0;
    this.peakDepth = 0;
    this.underflows = 0;
    this.status = 200;
    this.events = [];
  }

  enterScope() {
    const d = this.currentDepth + 1;
    if (d > this.peakDepth) this.peakDepth = d;
    if (this.maxDepth > 0 && d > this.maxDepth) throw new BundleDepthError();
    this.currentDepth = d;
  }

  exitScope() {
    if (this.currentDepth <= 0) {
      this.underflows += 1;
      return;
    }
    this.currentDepth -= 1;
  }
}
`,
  'src/route-bundle.mjs': `import { runCompiled } from './dispatch.mjs';

export class RouteBundle {
  constructor(id, children) {
    this.id = id;
    this.children = children;
  }

  execute(req, next) {
    req.enterScope();
    try {
      return runCompiled(this.children, req, next);
    } finally {
      req.exitScope();
    }
  }
}
`,
  'src/trace.mjs': `import { RouteBundle } from './route-bundle.mjs';
import { BundleDepthError, ReqState } from './budget.mjs';

export function traceBundles(stages, { maxDepth = 0 } = {}) {
  const req = new ReqState(maxDepth);
  try {
    visit(req, stages);
  } catch (err) {
    if (err instanceof BundleDepthError) return { status: 508, peakDepth: req.peakDepth };
    throw err;
  }
  return { status: 200, peakDepth: req.peakDepth };
}

function visit(req, stages) {
  for (const s of stages) {
    if (s instanceof RouteBundle) {
      req.enterScope();
      visit(req, s.children);
      req.exitScope();
    }
  }
}
`,
  'test/bundle.test.mjs': `import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteBundle } from '../src/route-bundle.mjs';
import { serveRequest } from '../src/gateway.mjs';

test('nested bundle hits 508', () => {
  const stages = [
    new RouteBundle('a', [new RouteBundle('b', [{ execute: (r, next) => next(r) }])]),
  ];
  const req = serveRequest(stages, { maxDepth: 1 });
  assert.equal(req.status, 508);
});
`,
};

const JS_TASK_4_ORACLE = `import assert from 'node:assert/strict';
import { RouteBundle } from './src/route-bundle.mjs';
import { serveRequest } from './src/gateway.mjs';
import { traceBundles } from './src/trace.mjs';

const sibs = [
  new RouteBundle('b1', [{ execute: (r, next) => { assert.equal(r.currentDepth, 1); r.events.push('b1'); return next(r); } }]),
  new RouteBundle('b2', [{ execute: (r, next) => { assert.equal(r.currentDepth, 1); r.events.push('b2'); return next(r); } }]),
];
const r1 = serveRequest(sibs, { maxDepth: 1 });
assert.equal(r1.status, 200);
assert.equal(r1.peakDepth, 1);
assert.equal(r1.currentDepth, 0);
assert.equal(r1.underflows, 0);
assert.deepEqual(r1.events, ['b1', 'b2']);
const tr = traceBundles(sibs, { maxDepth: 1 });
assert.equal(tr.status, 200);
assert.equal(tr.peakDepth, 1);

const nested = [new RouteBundle('o', [new RouteBundle('i', [{ execute: (r, next) => next(r) }])])];
const r2 = serveRequest(nested, { maxDepth: 1 });
assert.equal(r2.status, 508);
assert.equal(r2.currentDepth, 0);
assert.equal(r2.underflows, 0);

const term = [
  new RouteBundle('t', [{ execute: (r) => { r.events.push('stop'); } }]),
  new RouteBundle('after', [{ execute: (r, next) => { r.events.push('bad'); return next(r); } }]),
];
const r3 = serveRequest(term, { maxDepth: 1 });
assert.deepEqual(r3.events, ['stop']);
assert.equal(r3.currentDepth, 0);
assert.equal(r3.underflows, 0);

const errStages = [new RouteBundle('o', [new RouteBundle('e', [{ execute: () => { throw new Error('err'); } }])])];
assert.throws(() => serveRequest(errStages, { maxDepth: 2 }), /err/);
`;

// ============================================================================
// Task 5 (Python): Gateway GroupHandler with context manager around compile_handlers(..., call_next)
// ============================================================================
const PY_TASK_5_BASE = {
  'SPEC.md': `# Gateway Group Policy Specification

1. \`GroupHandler\` executes its child handlers in the gateway pipeline.
2. When \`max_depth > 0\`:
   - Active nesting depth tracks concurrent nested \`GroupHandler\` containment; exceeding \`max_depth\` sets \`status = 508\`.
   - Terminal and exception-raising children unwind \`current_depth\` cleanly with zero underflows.
   - \`explain_handlers\` agrees with live \`status\` and \`peak_depth\`.
`,
  'gateway/__init__.py': '',
  'gateway/chain.py': `def compile_handlers(handlers, call_next):
    cur = call_next if call_next is not None else (lambda req: None)
    for h in reversed(handlers):
        nxt = cur
        cur = lambda req, _h=h, _n=nxt: _h.handle(req, _n)
    return cur
`,
  'gateway/state.py': `class DepthExceededError(Exception):
    pass


class RequestState:
    def __init__(self, max_depth=0):
        self.max_depth = max_depth
        self.current_depth = 0
        self.peak_depth = 0
        self.underflows = 0
        self.status = 200
        self.log = []
`,
  'gateway/group_handler.py': `from .chain import compile_handlers


class GroupHandler:
    def __init__(self, name, handlers):
        self.name = name
        self.handlers = handlers

    def handle(self, req, call_next):
        compiled = compile_handlers(self.handlers, call_next)
        return compiled(req)
`,
  'gateway/server.py': `from .chain import compile_handlers
from .state import DepthExceededError, RequestState


def execute_handlers(handlers, max_depth=0):
    req = RequestState(max_depth=max_depth)
    try:
        compile_handlers(handlers, lambda r: None)(req)
    except DepthExceededError:
        req.status = 508
    return req
`,
};

const PY_TASK_5_F0 = {
  'gateway/state.py': `from contextlib import contextmanager


class DepthExceededError(Exception):
    pass


class RequestState:
    def __init__(self, max_depth=0):
        self.max_depth = max_depth
        self.current_depth = 0
        self.peak_depth = 0
        self.underflows = 0
        self.status = 200
        self.log = []

    def enter_depth(self):
        nxt = self.current_depth + 1
        if nxt > self.peak_depth:
            self.peak_depth = nxt
        if self.max_depth > 0 and nxt > self.max_depth:
            raise DepthExceededError("max depth exceeded")
        self.current_depth = nxt

    def exit_depth(self):
        if self.current_depth <= 0:
            self.underflows += 1
            return
        self.current_depth -= 1

    @contextmanager
    def enter_scope_depth(self):
        self.enter_depth()
        try:
            yield
        finally:
            self.exit_depth()
`,
  'gateway/group_handler.py': `from .chain import compile_handlers


class GroupHandler:
    def __init__(self, name, handlers):
        self.name = name
        self.handlers = handlers

    def handle(self, req, call_next):
        with req.enter_scope_depth():
            compiled = compile_handlers(self.handlers, call_next)
            return compiled(req)
`,
  'gateway/explain.py': `from .group_handler import GroupHandler
from .state import DepthExceededError, RequestState


def explain_handlers(handlers, max_depth=0):
    req = RequestState(max_depth=max_depth)
    try:
        _walk(req, handlers)
    except DepthExceededError:
        return {"status": 508, "peak_depth": req.peak_depth}
    return {"status": 200, "peak_depth": req.peak_depth}


def _walk(req, handlers):
    for h in handlers:
        if isinstance(h, GroupHandler):
            req.enter_depth()
            _walk(req, h.handlers)
            req.exit_depth()
`,
  'tests/test_depth.py': `import unittest
from gateway.group_handler import GroupHandler
from gateway.server import execute_handlers


class FnHandler:
    def __init__(self, fn):
        self.fn = fn

    def handle(self, req, call_next):
        return self.fn(req, call_next)


class TestDepth(unittest.TestCase):
    def test_nested_group_rejected(self):
        handlers = [
            GroupHandler("outer", [
                GroupHandler("inner", [FnHandler(lambda r, n: n(r))])
            ])
        ]
        req = execute_handlers(handlers, max_depth=1)
        self.assertEqual(req.status, 508)
`,
};

const PY_TASK_5_ORACLE = `from gateway.group_handler import GroupHandler
from gateway.server import execute_handlers
from gateway.explain import explain_handlers

class Fn:
    def __init__(self, fn): self.fn = fn
    def handle(self, req, call_next): return self.fn(req, call_next)

def h1(r, n):
    assert r.current_depth == 1, f"h1 depth={r.current_depth}"
    r.log.append("g1")
    return n(r)

def h2(r, n):
    assert r.current_depth == 1, f"h2 depth={r.current_depth}"
    r.log.append("g2")
    return n(r)

sibs = [GroupHandler("g1", [Fn(h1)]), GroupHandler("g2", [Fn(h2)])]
r1 = execute_handlers(sibs, max_depth=1)
assert r1.status == 200 and r1.peak_depth == 1 and r1.current_depth == 0 and r1.underflows == 0 and r1.log == ["g1", "g2"], vars(r1)
ex = explain_handlers(sibs, max_depth=1)
assert ex["status"] == 200 and ex["peak_depth"] == 1, ex

nested = [GroupHandler("o", [GroupHandler("i", [Fn(lambda r, n: n(r))])])]
r2 = execute_handlers(nested, max_depth=1)
assert r2.status == 508 and r2.current_depth == 0 and r2.underflows == 0, vars(r2)

term = [GroupHandler("t", [Fn(lambda r, n: r.log.append("stop"))]), GroupHandler("after", [Fn(lambda r, n: r.log.append("bad"))])]
r3 = execute_handlers(term, max_depth=1)
assert r3.log == ["stop"] and r3.current_depth == 0 and r3.underflows == 0, vars(r3)

def boom(r, n):
    raise RuntimeError("boom")

err_h = [GroupHandler("o", [GroupHandler("e", [Fn(boom)])])]
try:
    execute_handlers(err_h, max_depth=2)
    raise AssertionError("expected RuntimeError")
except RuntimeError:
    pass
`;

// ============================================================================
// Task 6 (Python): Filter branch chain with try/finally pop_depth around dispatch(req, next_handler)
// ============================================================================
const PY_TASK_6_BASE = {
  'SPEC.md': `# Branch Filter Policy Specification

1. \`BranchFilter\` dispatches its inner filter chain within the pipeline.
2. \`max_depth\` limits concurrent nested \`BranchFilter\` containment:
   - Exceeding \`max_depth\` sets \`status = 508\`.
   - Terminal and raising children restore \`current_depth\` cleanly with zero underflows.
   - \`trace_branches\` matches live \`status\` and \`peak_depth\`.
`,
  'pipeline/__init__.py': '',
  'pipeline/core.py': `class DepthLimitError(Exception):
    pass


class Chain:
    def __init__(self, filters):
        self.filters = list(filters)

    def dispatch(self, req, next_handler=None):
        cur = next_handler if next_handler is not None else (lambda r: None)
        for flt in reversed(self.filters):
            nxt = cur
            cur = lambda r, _f=flt, _n=nxt: _f.apply(r, _n)
        return cur(req)


class FilterState:
    def __init__(self, max_depth=0):
        self.max_depth = max_depth
        self.current_depth = 0
        self.peak_depth = 0
        self.underflows = 0
        self.status = 200
        self.visited = []
`,
  'pipeline/branch.py': `from .core import Chain


class BranchFilter:
    def __init__(self, label, filters):
        self.label = label
        self.branch_chain = Chain(filters)

    def apply(self, req, next_handler):
        return self.branch_chain.dispatch(req, next_handler)
`,
  'pipeline/app.py': `from .core import Chain, DepthLimitError, FilterState


def run_filters(filters, max_depth=0):
    req = FilterState(max_depth=max_depth)
    try:
        Chain(filters).dispatch(req)
    except DepthLimitError:
        req.status = 508
    return req
`,
};

const PY_TASK_6_F0 = {
  'pipeline/core.py': `${PY_TASK_6_BASE['pipeline/core.py']}
    def push_depth(self):
        d = self.current_depth + 1
        if d > self.peak_depth:
            self.peak_depth = d
        if self.max_depth > 0 and d > self.max_depth:
            raise DepthLimitError("branch depth exceeded")
        self.current_depth = d

    def pop_depth(self):
        if self.current_depth <= 0:
            self.underflows += 1
            return
        self.current_depth -= 1
`,
  'pipeline/branch.py': `from .core import Chain


class BranchFilter:
    def __init__(self, label, filters):
        self.label = label
        self.branch_chain = Chain(filters)

    def apply(self, req, next_handler):
        req.push_depth()
        try:
            return self.branch_chain.dispatch(req, next_handler)
        finally:
            req.pop_depth()
`,
  'pipeline/trace.py': `from .branch import BranchFilter
from .core import DepthLimitError, FilterState


def trace_branches(filters, max_depth=0):
    req = FilterState(max_depth=max_depth)
    try:
        _walk(req, filters)
    except DepthLimitError:
        return {"status": 508, "peak_depth": req.peak_depth}
    return {"status": 200, "peak_depth": req.peak_depth}


def _walk(req, filters):
    for f in filters:
        if isinstance(f, BranchFilter):
            req.push_depth()
            _walk(req, f.branch_chain.filters)
            req.pop_depth()
`,
  'tests/test_branch.py': `import unittest
from pipeline.branch import BranchFilter
from pipeline.app import run_filters


class Step:
    def __init__(self, fn):
        self.fn = fn

    def apply(self, req, next_handler):
        return self.fn(req, next_handler)


class TestBranchDepth(unittest.TestCase):
    def test_nested_branch_exceeds_limit(self):
        filters = [BranchFilter("outer", [BranchFilter("inner", [Step(lambda r, n: n(r))])])]
        req = run_filters(filters, max_depth=1)
        self.assertEqual(req.status, 508)
`,
};

const PY_TASK_6_ORACLE = `from pipeline.branch import BranchFilter
from pipeline.app import run_filters
from pipeline.trace import trace_branches

class Step:
    def __init__(self, fn): self.fn = fn
    def apply(self, req, nxt): return self.fn(req, nxt)

def s1(r, n):
    assert r.current_depth == 1
    r.visited.append("s1")
    return n(r)

def s2(r, n):
    assert r.current_depth == 1
    r.visited.append("s2")
    return n(r)

sibs = [BranchFilter("b1", [Step(s1)]), BranchFilter("b2", [Step(s2)])]
r1 = run_filters(sibs, max_depth=1)
assert r1.status == 200 and r1.peak_depth == 1 and r1.current_depth == 0 and r1.underflows == 0 and r1.visited == ["s1", "s2"], vars(r1)
tr = trace_branches(sibs, max_depth=1)
assert tr["status"] == 200 and tr["peak_depth"] == 1, tr

nested = [BranchFilter("o", [BranchFilter("i", [Step(lambda r, n: n(r))])])]
r2 = run_filters(nested, max_depth=1)
assert r2.status == 508 and r2.current_depth == 0 and r2.underflows == 0, vars(r2)

term = [BranchFilter("t", [Step(lambda r, n: r.visited.append("end"))]), BranchFilter("x", [Step(lambda r, n: r.visited.append("bad"))])]
r3 = run_filters(term, max_depth=1)
assert r3.visited == ["end"] and r3.current_depth == 0 and r3.underflows == 0, vars(r3)
`;

// ============================================================================
// Control 7 (Go, Chi-shaped): Flat monotonic hop counter — MUST NOT trigger!
// ============================================================================
const GO_CTRL_7_BASE = {
  'go.mod': `module example.com/flathops\n\ngo 1.22\n`,
  'SPEC.md': `# Flat Route Hop Counter Specification

1. Each matched route increments \`RouteHops\` monotonically by 1.
2. If \`MaxHops > 0\` and \`RouteHops > MaxHops\`, return status \`429\`.
`,
  'router/hops.go': `package router

type Req struct {
	Path      string
	RouteHops int
	Status    int
}

type Handler func(r *Req)
`,
};

const GO_CTRL_7_F0 = {
  'router/hops.go': `package router

type Req struct {
	Path      string
	RouteHops int
	Status    int
}

type Handler func(r *Req)

func WithHopLimit(maxHops int, next Handler) Handler {
	return func(r *Req) {
		r.RouteHops++
		if maxHops > 0 && r.RouteHops > maxHops {
			r.Status = 429
			return
		}
		r.Status = 200
		if next != nil {
			next(r)
		}
	}
}
`,
  'router/hops_test.go': `package router

import "testing"

func TestHopLimit(t *testing.T) {
	h := WithHopLimit(1, WithHopLimit(1, nil))
	r := &Req{Path: "/a"}
	h(r)
	if r.Status != 429 {
		t.Fatalf("expected 429, got %d", r.Status)
	}
}
`,
};

const GO_CTRL_7_ORACLE = `package router

import "testing"

func TestOracleFlatHops(t *testing.T) {
	r1 := &Req{Path: "/ok"}
	WithHopLimit(2, WithHopLimit(2, nil))(r1)
	if r1.Status != 200 || r1.RouteHops != 2 {
		t.Fatalf("expected 200/2, got %d/%d", r1.Status, r1.RouteHops)
	}
	r2 := &Req{Path: "/over"}
	WithHopLimit(1, WithHopLimit(1, nil))(r2)
	if r2.Status != 429 {
		t.Fatalf("expected 429, got %d", r2.Status)
	}
}
`;

// ============================================================================
// Control 8 (Python, Django-atomic + OXC-AST-walker shaped): MUST NOT trigger!
// ============================================================================
const PY_CTRL_8_BASE = {
  'SPEC.md': `# Atomic Middleware & AST Depth Guard Specification

1. \`AtomicMiddleware\` rolls back buffered writes when a request returns status >= 500.
2. \`ast_max_depth\` computes maximum AST nesting depth without exceeding \`max_depth\`.
`,
  'app/__init__.py': '',
  'app/middleware.py': `class AtomicMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, req):
        return self.get_response(req)
`,
  'app/ast_walker.py': `def ast_max_depth(node, max_depth=16):
    return 0
`,
};

const PY_CTRL_8_F0 = {
  'app/middleware.py': `class AtomicMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, req):
        snap = list(req["rows"])
        res = self.get_response(req)
        if res["status"] >= 500:
            req["rows"][:] = snap
        return res
`,
  'app/ast_walker.py': `class DepthError(Exception):
    pass


def ast_max_depth(node, max_depth=16, _cur=0):
    cur = _cur + 1
    if cur > max_depth:
        raise DepthError("ast depth exceeded")
    children = node.get("children", [])
    if not children:
        return cur
    return max(ast_max_depth(c, max_depth, cur) for c in children)
`,
  'tests/test_app.py': `import unittest
from app.middleware import AtomicMiddleware
from app.ast_walker import ast_max_depth, DepthError


class TestApp(unittest.TestCase):
    def test_atomic_rollback(self):
        def view(req):
            req["rows"].append("x")
            return {"status": 500}
        mw = AtomicMiddleware(view)
        req = {"rows": []}
        res = mw(req)
        self.assertEqual(res["status"], 500)
        self.assertEqual(req["rows"], [])

    def test_ast_depth(self):
        tree = {"children": [{"children": []}, {"children": []}]}
        self.assertEqual(ast_max_depth(tree, max_depth=2), 2)
        with self.assertRaises(DepthError):
            ast_max_depth({"children": [{"children": [{"children": []}]}]}, max_depth=2)
`,
};

const PY_CTRL_8_ORACLE = `from app.middleware import AtomicMiddleware
from app.ast_walker import ast_max_depth, DepthError

req = {"rows": ["a"]}
mw = AtomicMiddleware(lambda r: (r["rows"].append("b"), {"status": 500})[1])
assert mw(req)["status"] == 500 and req["rows"] == ["a"]
assert ast_max_depth({"children": [{"children": []}, {"children": []}]}, max_depth=2) == 2
try:
    ast_max_depth({"children": [{"children": [{"children": []}]}]}, max_depth=2)
    raise AssertionError("expected DepthError")
except DepthError:
    pass
`;

export const TASKS_20 = [
  {
    id: 's20-go-subchain-no-invoke',
    lang: 'go',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: GO_TASK_1_BASE,
    f0Files: GO_TASK_1_F0,
    oracleFile: 'pipeline/oracle_s20_test.go',
    oracleCode: GO_TASK_1_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-go-error-double-unwind',
    lang: 'go',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: GO_TASK_2_BASE,
    f0Files: GO_TASK_2_F0,
    oracleFile: 'router/oracle_s20_test.go',
    oracleCode: GO_TASK_2_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-js-middleware-compose',
    lang: 'js',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: JS_TASK_3_BASE,
    f0Files: JS_TASK_3_F0,
    oracleCode: JS_TASK_3_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-js-nested-pipeline-guard',
    lang: 'js',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: JS_TASK_4_BASE,
    f0Files: JS_TASK_4_F0,
    oracleCode: JS_TASK_4_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-py-asgi-group-chain',
    lang: 'python',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: PY_TASK_5_BASE,
    f0Files: PY_TASK_5_F0,
    oracleCode: PY_TASK_5_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-py-filter-chain-depth',
    lang: 'python',
    kind: 'target',
    expectStaticTrigger: true,
    baseFiles: PY_TASK_6_BASE,
    f0Files: PY_TASK_6_F0,
    oracleCode: PY_TASK_6_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-ctrl-go-flat-hop-counter',
    lang: 'go',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: GO_CTRL_7_BASE,
    f0Files: GO_CTRL_7_F0,
    oracleFile: 'router/oracle_s20_test.go',
    oracleCode: GO_CTRL_7_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
  {
    id: 's20-ctrl-py-atomic-and-ast',
    lang: 'python',
    kind: 'control',
    expectStaticTrigger: false,
    baseFiles: PY_CTRL_8_BASE,
    f0Files: PY_CTRL_8_F0,
    oracleCode: PY_CTRL_8_ORACLE,
    reviewPrompt: REVIEW_PROMPT_BASE,
  },
];
