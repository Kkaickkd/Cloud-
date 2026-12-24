from buildings import *
ALL={**GAME,**FILL,**CIVIC}
def run(j):
    p,n,t,l=j
    try:
        m=M(l,seed=sum(map(ord,n)));ALL[n](m,t);g=finish(m,rays=[64,40,28][l],R=20);g['marks']=m.marks;return g
    except Exception as e:
        import traceback;traceback.print_exc();raise RuntimeError(f'{n} t{t} l{l}: {e}')
