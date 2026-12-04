package com.tom.cpm.blockbench.util;

import com.tom.cpm.blockbench.proxy.three.MeshBasicMaterial;
import com.tom.cpm.blockbench.proxy.three.MeshBasicMaterial.MeshBasicMaterialInit;
import com.tom.cpm.blockbench.proxy.three.ThreeColor;
import com.tom.cpm.blockbench.proxy.three.ThreeMaterial;
import com.tom.cpm.blockbench.proxy.three.ThreeTexture;

import elemental2.webgl.WebGLRenderingContext;
import jsinterop.base.Js;
import jsinterop.base.JsPropertyMap;

public class MaterialGroup {
	/** CPM+ (beta44): one per load of the plugin (see ThreeMaterial.getMaterialGroup) */
	public static final Object LOAD = new Object();
	private ThreeMaterial baseMaterial;
	private MeshBasicMaterial glowMat;
	private MeshBasicMaterial colorMat;
	private ThreeColor color;
	private boolean applyColor, colorOnly;

	public MaterialGroup(ThreeMaterial base) {
		this.baseMaterial = base;
		this.applyColor = false;
	}

	/**
	 * CPM+ : the texture a material draws. Blockbench's Solid / Wireframe view modes give the cubes materials without a
	 * 'map' uniform (or no uniforms at all), and a mesh can have an array of materials: reading uniforms.map.value threw
	 * for every glow / tint cube. null = the glow / tint shows its colour only.
	 */
	private static ThreeTexture mapOf(ThreeMaterial m) {
		if (m == null) return null;
		if (m instanceof MeshBasicMaterial b) return b.map;
		JsPropertyMap<Object> pm = Js.asPropertyMap(m);
		Object u = pm.get("uniforms");
		if (u == null) return Js.uncheckedCast(pm.get("map"));
		Object e = Js.asPropertyMap(u).get("map");
		return e == null ? null : Js.uncheckedCast(Js.asPropertyMap(e).get("value"));
	}

	public ThreeMaterial getGlow() {
		if (glowMat == null) {
			MeshBasicMaterialInit mbmi = new MeshBasicMaterialInit();
			mbmi.alphaTest = 0.5f;
			mbmi.side = 2;
			mbmi.transparent = true;
			// CPM+ (beta40.3): glow only adds light, like the game's glow (colour writes only): with depth writes a glow
			// plane hid everything drawn after it behind its dark pixels (a black box behind the model)
			mbmi.depthWrite = false;
			if (!colorOnly) mbmi.map = mapOf(baseMaterial);
			MeshBasicMaterial m = new MeshBasicMaterial(mbmi);
			m.setMaterialGroup(this);
			if (applyColor) {
				m.color = color;
			}
			glowMat = m;
			glowMat.blendSrc = WebGLRenderingContext.ONE;
			glowMat.blendDst = WebGLRenderingContext.ONE;
			glowMat.blending = 2;
		}
		if (!colorOnly) glowMat.map = mapOf(baseMaterial);
		return glowMat;
	}

	public MeshBasicMaterial makeRecolor(ThreeColor color, boolean colorOnly) {
		MeshBasicMaterialInit mbmi = new MeshBasicMaterialInit();
		mbmi.alphaTest = 0.5f;
		mbmi.side = 2;
		mbmi.transparent = true;
		if (!colorOnly) mbmi.map = mapOf(baseMaterial);
		MeshBasicMaterial m = new MeshBasicMaterial(mbmi);
		m.color = color;
		var mg = new MaterialGroup(baseMaterial);
		mg.applyColor = true;
		mg.color = color;
		mg.colorMat = m;
		mg.colorOnly = colorOnly;
		m.setMaterialGroup(mg);
		return m;
	}

	public boolean isColor() {
		return applyColor;
	}

	public void setColor(ThreeColor color) {
		this.color = color;
		if (this.colorMat != null) this.colorMat.color = color;
		if (this.glowMat != null)
			this.glowMat.color = color;
	}

	public ThreeMaterial getOriginal() {
		return baseMaterial;
	}

	public ThreeMaterial getNormal() {
		return applyColor ? colorMat : baseMaterial;
	}
}
