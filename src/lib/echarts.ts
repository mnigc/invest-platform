import * as echarts from 'echarts/core'
import { LineChart, BarChart, ScatterChart, CustomChart, LinesChart } from 'echarts/charts'
import {
  TitleComponent, GridComponent, TooltipComponent, LegendComponent,
  DataZoomComponent, MarkLineComponent, MarkAreaComponent,
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'

echarts.use([
  LineChart, BarChart, ScatterChart, CustomChart, LinesChart,
  TitleComponent, GridComponent, TooltipComponent, LegendComponent,
  DataZoomComponent, MarkLineComponent, MarkAreaComponent,
  CanvasRenderer,
])

export default echarts
