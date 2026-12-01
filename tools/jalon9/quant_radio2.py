# C-RADIO 2 (point 86) : compression 8 bits, sauf les couches choisies (mode « fc2 » : couches 3072 → 768, aux valeurs
# extrêmes, gardées en pleine précision). Usage : python quant_radio2.py entrée.onnx sortie.onnx fc2
import sys, onnx, numpy as np, os
from onnx import numpy_helper
from onnxruntime.quantization import quantize_dynamic, QuantType
src=sys.argv[1]; dst=sys.argv[2]; mode=sys.argv[3]
m=onnx.load(src); init={i.name:i for i in m.graph.initializer}
excl=[]
mm=[n for n in m.graph.node if n.op_type in ('MatMul','Gemm')]
for i,n in enumerate(mm):
    w=[init[x] for x in n.input if x in init]
    shp=tuple(w[0].dims) if w else None
    if mode=='fc2' and shp==(3072,768): excl.append(n.name)
    if mode=='edges' and (i<4 or i>=len(mm)-6): excl.append(n.name)
    if mode=='fc2edges' and (shp==(3072,768) or i<4 or i>=len(mm)-6): excl.append(n.name)
print(len(mm),'MatMul, exclus',len(excl))
quantize_dynamic(src,dst,op_types_to_quantize=['MatMul','Gemm'],weight_type=QuantType.QInt8,per_channel=True,nodes_to_exclude=excl)
print(dst, os.path.getsize(dst)/1e6,'Mo')
