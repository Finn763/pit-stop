"""Count reached assert statements without evaluating their arguments twice."""
import sys

startup_modules = set(sys.modules)

import ast
import atexit
import os
import types


class Observe(ast.NodeTransformer):
    def visit_Assert(self, node):
        call = ast.Call(ast.Name('<observe assert>', ast.Load()), [], [])
        return [ast.copy_location(ast.Expr(call), node), node]


def instrument(source, path):
    tree = ast.parse(source, path)
    code = compile(ast.fix_missing_locations(Observe().visit(tree)), path, 'exec')
    return code, tree


def restore_imports():
    # Keep our references without preselecting stdlib modules such as ast.
    for name in sys.modules.keys() - startup_modules:
        del sys.modules[name]


def run_unittest(observe):
    import runpy
    from importlib.machinery import SourceFileLoader

    # Let Python resolve every import first. Only transform project source
    # selected by its ordinary file loader, including dotted test selectors.
    root = os.getcwd()
    original = SourceFileLoader.exec_module

    def load(loader, module):
        path = loader.path
        if not os.path.abspath(path).startswith(root + os.sep):
            return original(loader, module)
        code, _ = instrument(loader.get_data(path), path)
        module.__dict__['<observe assert>'] = observe
        exec(code, module.__dict__)

    SourceFileLoader.exec_module = load
    sys.path[0] = root
    sys.argv = sys.argv[2:]
    runpy.run_module('unittest', run_name='__main__', alter_sys=True)


def main():
    suite = sys.argv[1] == '-m'
    count = 0
    test_start = 0
    active = set()

    def observe(caller=None):
        nonlocal count
        scope = (caller or sys._getframe(1)).f_globals
        if scope.get('<observe assert>') is observe and scope.get('__name__') in active:
            count += 1

    def profile(frame, event, arg):
        nonlocal count, test_start, active
        if event != 'call':
            return
        origin = frame.f_globals.get('__name__')
        name = frame.f_code.co_name
        # Discard assertions belonging to a case unittest itself discounts.
        if origin == 'unittest.result':
            if name == 'startTest':
                test_start = count
                if suite:
                    # Include inherited cases, but only instrumented project
                    # modules can contribute, never TestCase's own helpers.
                    active = {cls.__module__ for cls in type(frame.f_locals['test']).__mro__}
            elif name in ('addExpectedFailure', 'addSkip', 'stopTest'):
                if name == 'stopTest':
                    test_start = count
                else:
                    count = test_start
                if suite:
                    active.clear()
        elif origin == 'unittest.case' and name.startswith('assert') and frame.f_back:
            observe(frame.f_back)

    def report():
        if not suite or sys.getprofile() is profile:
            os.write(3, (str(count) + '\n').encode('ascii'))

    atexit.register(report)
    if suite:
        restore_imports()
        sys.setprofile(profile)
        return run_unittest(observe)

    path = os.path.abspath(sys.argv[-1])
    if sys.argv[1] == '--stdin':
        source = sys.stdin.buffer.read()
    else:
        with open(path, 'rb') as script:
            source = script.read()
    code, tree = instrument(source, path)

    original = sys.excepthook
    # CPython can clear __file__ before calling the exception hook.
    observer_path = __file__

    def report_error(kind, error, trace):
        while trace and trace.tb_frame.f_code.co_filename == observer_path:
            trace = trace.tb_next
        error.__traceback__ = trace
        original(kind, error, trace)

    sys.excepthook = report_error
    module = types.ModuleType('__main__')
    module.__file__ = path
    module.__dict__['<observe assert>'] = observe
    active.add('__main__')
    sys.modules['__main__'] = module
    sys.path[0] = os.path.dirname(path)
    sys.argv = sys.argv[-1:]
    if any(isinstance(n, ast.ClassDef) or (isinstance(n, ast.Attribute) and n.attr.startswith('assert'))
           for n in ast.walk(tree)):
        sys.setprofile(profile)
    restore_imports()
    exec(code, module.__dict__)


main()
