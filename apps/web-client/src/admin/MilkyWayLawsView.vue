<script setup lang="ts">
import { Lock } from '@element-plus/icons-vue';
import { MILKY_WAY_LAWS } from '@stars/contracts';

const imfRows = Object.entries(MILKY_WAY_LAWS.galaxy.main_sequence_imf).map(([spectral, share]) => ({
  spectral: `${spectral} 型主序星`,
  percent: `${(share * 100).toFixed(1)}%`,
  note:
    spectral === 'M'
      ? '红矮星占银河系主序星绝大多数（RECONS 邻域普查）'
      : spectral === 'K'
        ? '橙矮星，长寿命稳定宜居宿主星'
        : spectral === 'G'
          ? '类太阳黄矮星（太阳 1.0 L☉）'
          : spectral === 'F'
            ? '黄白矮星，主序寿命约 2–4 Gyr'
            : spectral === 'A'
              ? '白蓝星，强紫外辐射'
              : '大质量蓝巨/主序星，短寿命',
}));
</script>

<template>
  <div class="page-stack">
    <el-card shadow="never">
      <div class="page-toolbar">
        <div class="page-title-block">
          <div class="title-badges">
            <h2>银河物理法则（只读基准）</h2>
            <el-tag type="info" effect="dark" size="small">
              <el-icon style="vertical-align: -2px; margin-right: 4px"><Lock /></el-icon>
              客观宇宙常量 · 永久固化
            </el-tag>
          </div>
          <p>《光锥之外》以真实银河系结构与物理学为底色。以下参数由仿真核心永久锁定，不可在管理端修改。</p>
        </div>
      </div>
      <el-alert
        title="设计铁律：后台只校准文明侧工程/社会耐受与可扩展事件目录，绝不篡改银河结构、恒星数量、光速因果或热力学定律。"
        type="info"
        show-icon
        :closable="false"
        style="margin-top: 14px"
      />
    </el-card>

    <el-row :gutter="16">
      <el-col :xs="24" :lg="12">
        <el-card shadow="never" header="一、银河系宏观结构（Galaxy Structure）">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="银盘模拟半径">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.sector_radius_ly.toLocaleString() }} ly</span>
            </el-descriptions-item>
            <el-descriptions-item label="太阳银心距">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.solar_galactocentric_r_ly.toLocaleString() }} ly</span>
            </el-descriptions-item>
            <el-descriptions-item label="薄盘径向标长">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.thin_disk_radial_scale_ly.toLocaleString() }} ly</span>
            </el-descriptions-item>
            <el-descriptions-item label="薄盘 / 厚盘垂向标高">
              <span class="mono">
                {{ MILKY_WAY_LAWS.galaxy.thin_disk_vertical_scale_ly }} /
                {{ MILKY_WAY_LAWS.galaxy.thick_disk_vertical_scale_ly }} ly
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="太阳邻域恒星密度">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.solar_neighborhood_rho_stars_per_ly3 }} stars/ly³</span>
            </el-descriptions-item>
            <el-descriptions-item label="厚盘本地占比">
              <span class="mono">{{ (MILKY_WAY_LAWS.galaxy.thick_disk_local_fraction * 100).toFixed(0) }}%</span>
            </el-descriptions-item>
            <el-descriptions-item label="主旋臂条数">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.spiral_arm_count }} 条</span>
            </el-descriptions-item>
            <el-descriptions-item label="银河星域划分">
              <span class="mono">{{ MILKY_WAY_LAWS.galaxy.sector_count_total.toLocaleString() }} 星域</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-card>
      </el-col>

      <el-col :xs="24" :lg="12">
        <el-card shadow="never" header="二、近邻主序星 IMF 分布（RECONS 校准）">
          <el-table :data="imfRows" size="small" border stripe>
            <el-table-column prop="spectral" label="光谱型" width="120" />
            <el-table-column prop="percent" label="真实占比" width="100" align="right">
              <template #default="{ row }"><span class="mono">{{ row.percent }}</span></template>
            </el-table-column>
            <el-table-column prop="note" label="天体物理说明" />
          </el-table>
        </el-card>
      </el-col>
    </el-row>

    <el-row :gutter="16">
      <el-col :xs="24" :lg="12">
        <el-card shadow="never" header="三、光锥因果与多信使传播（Relativity & Lightcone）">
          <el-descriptions :column="1" border size="small">
            <el-descriptions-item label="光速与信号传播速率">
              <span class="mono">{{ MILKY_WAY_LAWS.relativity_and_lightcone.signal_speed_ly_per_yr.toFixed(2) }} ly / 模拟年 (1.00c)</span>
            </el-descriptions-item>
            <el-descriptions-item label="因果光锥到达律">
              <code>{{ MILKY_WAY_LAWS.relativity_and_lightcone.causal_horizon_rule }}</code>
            </el-descriptions-item>
            <el-descriptions-item label="电磁波 / 中微子通量衰减律">
              <code>{{ MILKY_WAY_LAWS.relativity_and_lightcone.em_neutrino_flux_law }}</code>（电磁波叠加星际消光）
            </el-descriptions-item>
            <el-descriptions-item label="引力波应变幅度衰减律">
              <code>{{ MILKY_WAY_LAWS.relativity_and_lightcone.gw_strain_law }}</code>（无星际消光）
            </el-descriptions-item>
            <el-descriptions-item label="亚光速星际远征巡航速度">
              <span class="mono">{{ MILKY_WAY_LAWS.relativity_and_lightcone.expedition_speed_c }}c</span>
            </el-descriptions-item>
          </el-descriptions>
        </el-card>
      </el-col>

      <el-col :xs="24" :lg="12">
        <el-card shadow="never" header="四、热力学、戴森云与高能天体灾害基准">
          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="太阳光度 L☉">
              <span class="mono">{{ MILKY_WAY_LAWS.thermodynamics_and_dyson.solar_luminosity_w.toExponential(3) }} W</span>
            </el-descriptions-item>
            <el-descriptions-item label="Stefan-Boltzmann σ">
              <span class="mono">{{ MILKY_WAY_LAWS.thermodynamics_and_dyson.stefan_boltzmann_w_m2_k4.toExponential(3) }}</span>
            </el-descriptions-item>
            <el-descriptions-item label="1 AU 黑体平衡温">
              <span class="mono">{{ MILKY_WAY_LAWS.thermodynamics_and_dyson.solar_blackbody_1au_k }} K</span>
            </el-descriptions-item>
            <el-descriptions-item label="结构热限 / 辐射下限">
              <span class="mono">
                {{ MILKY_WAY_LAWS.thermodynamics_and_dyson.structural_temp_limit_k }} K /
                {{ MILKY_WAY_LAWS.thermodynamics_and_dyson.min_passive_radiator_k_floor }} K
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="超新星电离灭绝通量">
              <span class="mono">{{ MILKY_WAY_LAWS.astrophysical_hazards.sn_ionizing_extinction_fluence_j_m2.toExponential(1) }} J/m² @ 25 ly</span>
            </el-descriptions-item>
            <el-descriptions-item label="GRB 喷流物理半张角">
              <span class="mono">
                {{ MILKY_WAY_LAWS.astrophysical_hazards.grb_jet_half_angle_deg }}° (轴向 ×{{ MILKY_WAY_LAWS.astrophysical_hazards.grb_on_axis_amplification }})
              </span>
            </el-descriptions-item>
            <el-descriptions-item label="卡尔达肖夫换算" :span="2">
              <code>{{ MILKY_WAY_LAWS.thermodynamics_and_dyson.kardashev_formula }}</code>
            </el-descriptions-item>
            <el-descriptions-item label="主序恒星光度演化律" :span="2">
              <code>{{ MILKY_WAY_LAWS.astrophysical_hazards.ms_luminosity_law }}</code>
            </el-descriptions-item>
          </el-descriptions>
        </el-card>
      </el-col>
    </el-row>
  </div>
</template>

<style scoped>
.title-badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
