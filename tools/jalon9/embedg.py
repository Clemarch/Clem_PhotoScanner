# Lecture des cases de Kumo, colonnes regroupées à l'avance (par l'app) : plus aucun calcul ne dépend du nombre de
# colonnes, le fichier ONNX accepte donc toute largeur (point 86).
import torch
from staged import *
CE=RE.cell_embedding; G=CE.group_size
def group_index(C):
    return [[(c + (2**g - 1)) % C for g in range(G)] for c in range(C)]
class EmbedG(torch.nn.Module):
    def forward(s,xg,mg):                     # xg, mg : [r, C, G] (valeurs complétées, cases vides)
        f=CE.num_freq.to(torch.float32)       # [G, F]
        a=xg.unsqueeze(-1)*f                  # [r, C, G, F]
        four=torch.cat([a.sin(),a.cos()],-1)  # [r, C, G, 2F]
        W=CE.num_lin.weight                   # [D, 2F]
        out=torch.matmul(four,W.t()).sum(-2)+G*CE.num_lin.bias   # [r, C, D]
        out=out+CE.nan_lin(mg)
        r=xg.shape[0]
        ro=RE.readout_token.unsqueeze(0).expand(r,K,D)
        return torch.cat([ro,out],1)
if __name__=='__main__':
    import pickle, numpy as np
    d=pickle.load(open('cap.pkl','rb')); Cp=d['CAP']; x=torch.cat([Cp[0]['x'],Cp[8]['x']],0); y=Cp[0]['y']; Rt=y.shape[0]
    im=torch.nanmean(x[:Rt],0,keepdim=True); im=torch.where(im.isnan(),torch.zeros_like(im),im)
    for C in (x.shape[1], 37):
        xx=x[:64,:C]; imm=im[:,:C]
        ref=Embed()(xx,imm)
        miss=xx.isnan(); xi=torch.where(miss,imm,xx)
        idx=torch.tensor(group_index(C))
        got=EmbedG()(xi[:,idx],miss[:,idx].float())
        print(C,'écart',(ref-got).abs().max().item())
